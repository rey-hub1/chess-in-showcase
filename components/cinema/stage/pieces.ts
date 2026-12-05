// Bidak Staunton prosedural. Tubuh dari profil lathe yang dihaluskan spline,
// kuda dari siluet ekstrusi yang diruncingkan, mahkota dan benteng dari potongan
// geometri asli. Semua mengikuti PIECE_METRICS dan konvensi: alas di titik pangkal,
// +y ke atas, depan menghadap -z.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PIECE_METRICS } from "@/lib/cinema/space";
import type { Color, PieceKind } from "@/lib/cinema/types";
import type { PieceFactory, PieceModel } from "./contracts";

type Profile = [number, number][];

const RADIAL = 72;

/** Profil alas yang sama untuk semua bidak, diskalakan ke jari-jari alasnya. */
function base(r: number): Profile {
  return [
    [0, 0], [r, 0], [r, 0.03], [r * 0.985, 0.045], [r * 0.93, 0.058], [r * 0.9, 0.07],
    [r * 0.915, 0.085], [r * 0.9, 0.1], [r * 0.8, 0.115], [r * 0.74, 0.13],
  ];
}

/** Haluskan profil: titik bertanda `sharp` (radius negatif) dijadikan sudut tajam. */
function lathe(points: Profile, segments = RADIAL): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  // Catmull-Rom per potongan antara titik tajam berurutan.
  const runs: THREE.Vector2[][] = [[]];
  for (const [r, y] of points) {
    const v = new THREE.Vector2(Math.abs(r), y);
    runs[runs.length - 1].push(v);
    if (r < 0) runs.push([v]);
  }
  for (const run of runs) {
    if (run.length < 3) { run.forEach((v) => pts.push(v)); continue; }
    const curve = new THREE.SplineCurve(run);
    curve.getPoints(run.length * 6).forEach((v) => pts.push(v));
  }
  const unique = pts.filter((v, i) => i === 0 || v.distanceTo(pts[i - 1]) > 1e-4);
  return new THREE.LatheGeometry(unique, segments).toNonIndexed();
}

function arc(cx: number, cy: number, r: number, from: number, to: number, steps: number): Profile {
  const out: Profile = [];
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    out.push([Math.max(0, cx + Math.cos(a) * r), cy + Math.sin(a) * r]);
  }
  return out;
}

function prep(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((g.getAttribute("position").count) * 2), 2));
  g.deleteAttribute("uv1");
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  return g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map(prep), false);
  if (!merged) throw new Error("gagal menggabungkan geometri bidak");
  return merged;
}

/* -------------------------------------------------------------------------- */
/* Bentuk tiap bidak                                                          */
/* -------------------------------------------------------------------------- */

function pawn(): THREE.BufferGeometry {
  const m = PIECE_METRICS.p;
  const headY = m.height - m.headRadius;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.2, 0.15], [0.15, 0.2], [0.115, 0.28], [0.098, 0.37], [-0.094, 0.43],
    [0.15, 0.445], [0.158, 0.46], [-0.15, 0.475], [0.1, 0.49], [-0.085, 0.51],
    ...arc(0, headY, m.headRadius, -Math.PI / 2 + 0.55, Math.PI / 2, 14),
  ];
  return lathe(body);
}

function rook(): THREE.BufferGeometry {
  const m = PIECE_METRICS.r;
  const outer = 0.27;
  const inner = 0.19;
  const top = m.height;
  const merlonBase = top - 0.09;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.25, 0.16], [0.215, 0.24], [0.2, 0.4], [0.198, 0.58], [-0.205, 0.66],
    [0.26, 0.69], [-0.265, 0.71], [0.24, 0.73], [-0.24, 0.745], [0.262, 0.77], [-outer, 0.8],
    [outer, merlonBase], [-inner, merlonBase], [inner, merlonBase - 0.06], [0, merlonBase - 0.06],
  ];
  const parts = [lathe(body)];
  // Enam merlon berupa sektor cincin yang diekstrusi, dengan celah sungguhan di antaranya.
  const count = 6;
  const gap = 0.32;
  for (let i = 0; i < count; i++) {
    const a0 = (i / count) * Math.PI * 2 + gap / 2;
    const a1 = ((i + 1) / count) * Math.PI * 2 - gap / 2;
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outer, a0, a1, false);
    shape.absarc(0, 0, inner, a1, a0, true);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: top - merlonBase - 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 10,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, merlonBase + 0.006, 0);
    parts.push(g);
  }
  return merge(parts);
}

function bishop(): THREE.BufferGeometry {
  const m = PIECE_METRICS.b;
  const finialR = 0.045;
  const mitreTop = m.height - finialR * 2 + 0.01;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.21, 0.16], [0.155, 0.24], [0.125, 0.38], [0.108, 0.52], [-0.105, 0.6],
    [0.175, 0.63], [-0.182, 0.65], [0.12, 0.675], [-0.1, 0.69], [0.15, 0.71], [-0.14, 0.725],
    [0.1, 0.74], [0.128, 0.78], [0.15, 0.85], [0.152, 0.91], [0.138, 0.98], [0.105, 1.05],
    [0.055, mitreTop - 0.02], [0.03, mitreTop], [0, mitreTop + 0.005],
    ...arc(0, m.height - finialR, finialR, -Math.PI / 2, Math.PI / 2, 8),
  ];
  const g = lathe(body, 96);
  carveSlit(g);
  return g;
}

/** Celah miring khas gajah: tekan verteks mitra di sekitar bidang miring ke arah sumbu. */
function carveSlit(g: THREE.BufferGeometry) {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const n = new THREE.Vector3(0.75, 0.66, 0).normalize();
  const p0 = new THREE.Vector3(0, 0.93, 0);
  const v = new THREE.Vector3();
  const width = 0.022;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y < 0.77 || v.y > 1.12 || v.x < -0.01) continue;
    const d = v.clone().sub(p0).dot(n);
    if (Math.abs(d) > width) continue;
    const k = 1 - (d / width) ** 2;
    const depth = 0.55 * k * Math.min(1, v.x / 0.06 + 0.4);
    pos.setXYZ(i, v.x * (1 - depth), v.y, v.z * (1 - depth * 0.6));
  }
  g.computeVertexNormals();
}

function queen(): THREE.BufferGeometry {
  const m = PIECE_METRICS.q;
  const finialR = 0.05;
  const rimY = 1.24;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.23, 0.16], [0.17, 0.25], [0.14, 0.42], [0.122, 0.62], [-0.118, 0.76],
    [0.2, 0.8], [-0.21, 0.82], [0.14, 0.85], [-0.12, 0.865], [0.17, 0.885], [-0.165, 0.9],
    [0.12, 0.92], [0.14, 1.0], [0.175, 1.1], [0.205, 1.19], [-0.215, rimY],
    [0.2, rimY + 0.012], [0.15, rimY + 0.01], [0.12, rimY + 0.05], [0.075, rimY + 0.09], [0.03, rimY + 0.11], [0, rimY + 0.115],
    ...arc(0, m.height - finialR, finialR, -Math.PI / 2, Math.PI / 2, 8),
  ];
  const parts = [lathe(body)];
  const points = 9;
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const x = Math.cos(a) * 0.195;
    const z = Math.sin(a) * 0.195;
    const spike = new THREE.ConeGeometry(0.03, 0.07, 10);
    spike.translate(x, rimY + 0.04, z);
    const ball = new THREE.SphereGeometry(0.027, 12, 8);
    ball.translate(x, rimY + 0.085, z);
    parts.push(spike, ball);
  }
  return merge(parts);
}

function king(): THREE.BufferGeometry {
  const m = PIECE_METRICS.k;
  const crownTop = 1.36;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.235, 0.16], [0.175, 0.25], [0.15, 0.45], [0.13, 0.68], [-0.126, 0.84],
    [0.21, 0.88], [-0.22, 0.9], [0.15, 0.93], [-0.13, 0.945], [0.18, 0.965], [-0.175, 0.98],
    [0.13, 1.0], [0.15, 1.08], [0.185, 1.18], [0.2, 1.25], [-0.205, 1.27], [0.17, 1.285],
    [0.12, 1.31], [0.075, 1.335], [0.05, crownTop - 0.005], [0, crownTop],
  ];
  const parts = [lathe(body)];
  // Salib pattee: sisi lebarnya menghadap sumbu z.
  const cross = new THREE.Shape();
  const w = 0.042;
  const arm = 0.1;
  cross.moveTo(-w, 0);
  cross.lineTo(w, 0);
  cross.lineTo(w * 0.8, 0.1);
  cross.lineTo(arm, 0.085);
  cross.lineTo(arm, 0.155);
  cross.lineTo(w * 0.8, 0.14);
  cross.lineTo(w * 1.15, m.height - crownTop);
  cross.lineTo(-w * 1.15, m.height - crownTop);
  cross.lineTo(-w * 0.8, 0.14);
  cross.lineTo(-arm, 0.155);
  cross.lineTo(-arm, 0.085);
  cross.lineTo(-w * 0.8, 0.1);
  cross.closePath();
  const crossGeo = new THREE.ExtrudeGeometry(cross, { depth: 0.045, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2 });
  crossGeo.translate(0, crownTop - 0.025, -0.0225);
  // Tinggi akhir tepat sesuai metrik.
  crossGeo.computeBoundingBox();
  const overshoot = crossGeo.boundingBox!.max.y - m.height;
  crossGeo.translate(0, -overshoot, 0);
  parts.push(crossGeo);
  return merge(parts);
}

/** Kepala kuda: siluet bersudut lembut, diekstrusi lalu diruncingkan seperti pahatan. */
function knight(): THREE.BufferGeometry {
  const m = PIECE_METRICS.n;
  const body: Profile = [
    ...base(m.baseRadius),
    [0.24, 0.15], [-0.235, 0.17], [0.25, 0.185], [-0.25, 0.2], [0.2, 0.215], [0, 0.215],
  ];
  const parts = [lathe(body)];

  // Siluet dalam bidang (X maju, Y atas); maju = -z dunia.
  const s = new THREE.Shape();
  s.moveTo(-0.2, 0.2);
  s.bezierCurveTo(-0.27, 0.36, -0.25, 0.55, -0.19, 0.72);
  s.bezierCurveTo(-0.15, 0.86, -0.1, 0.96, -0.07, 1.02);
  s.lineTo(-0.04, m.height - 0.005);
  s.lineTo(0.0, 1.01);
  s.bezierCurveTo(0.06, 0.99, 0.12, 0.93, 0.18, 0.84);
  s.bezierCurveTo(0.24, 0.76, 0.3, 0.7, 0.315, 0.65);
  s.bezierCurveTo(0.325, 0.6, 0.3, 0.565, 0.265, 0.57);
  s.bezierCurveTo(0.21, 0.58, 0.15, 0.6, 0.1, 0.585);
  s.bezierCurveTo(0.06, 0.57, 0.05, 0.52, 0.09, 0.47);
  s.bezierCurveTo(0.15, 0.4, 0.2, 0.3, 0.19, 0.2);
  s.closePath();
  const depth = 0.15;
  const head = new THREE.ExtrudeGeometry(s, {
    depth, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.045, bevelSegments: 6, curveSegments: 28, steps: 2,
  });
  head.translate(0, 0, -depth / 2);
  // Runcingkan: moncong menyempit, leher dan rahang melebar.
  const pos = head.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const X = pos.getX(i);
    const Y = pos.getY(i);
    let k = 1;
    if (X > 0.08) k *= THREE.MathUtils.lerp(1, 0.62, THREE.MathUtils.smoothstep(X, 0.08, 0.33));
    if (Y < 0.45) k *= THREE.MathUtils.lerp(1.28, 1, THREE.MathUtils.smoothstep(Y, 0.2, 0.45));
    if (Y > 0.9) k *= THREE.MathUtils.lerp(1, 0.7, THREE.MathUtils.smoothstep(Y, 0.9, 1.1));
    pos.setZ(i, pos.getZ(i) * k);
  }
  head.computeVertexNormals();
  // Ekstrusi pada bidang XY dengan tebal di z; putar agar maju (X) menjadi -z dunia.
  head.rotateY(Math.PI / 2);
  parts.push(head);

  // Mata, lubang hidung, dan surai.
  for (const side of [-1, 1]) {
    const eye = new THREE.SphereGeometry(0.026, 12, 8);
    eye.translate(side * 0.122, 0.86, -0.1);
    const nostril = new THREE.SphereGeometry(0.018, 10, 6);
    nostril.translate(side * 0.072, 0.64, -0.29);
    parts.push(eye, nostril);
  }
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const y = THREE.MathUtils.lerp(0.95, 0.42, t);
    const z = THREE.MathUtils.lerp(0.09, 0.25, Math.sin(t * Math.PI * 0.55));
    const lock = new THREE.SphereGeometry(0.05, 12, 8);
    lock.scale(0.55, 1, 0.75);
    lock.translate(0, y, z);
    parts.push(lock);
  }
  return merge(parts);
}

/* -------------------------------------------------------------------------- */
/* Material                                                                   */
/* -------------------------------------------------------------------------- */

const PIECE_SHADER_KEY = "cinema-piece-v1";

interface FxUniforms {
  uGlow: { value: number };
  uHeat: { value: number };
  uDim: { value: number };
  uHeight: { value: number };
}

/** Pasang glow (pinggiran emas), heat (retak bara), dim (gelap) pada material fisik. */
export function installPieceFx(material: THREE.MeshPhysicalMaterial, uniforms: FxUniforms) {
  material.customProgramCacheKey = () => PIECE_SHADER_KEY;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObjPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjPos = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vObjPos;
uniform float uGlow;
uniform float uHeat;
uniform float uDim;
uniform float uHeight;
float cHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cHash(i), cHash(i + vec3(1,0,0)), f.x), mix(cHash(i + vec3(0,1,0)), cHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cHash(i + vec3(0,0,1)), cHash(i + vec3(1,0,1)), f.x), mix(cHash(i + vec3(0,1,1)), cHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - uDim * 0.72;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
if (uHeat > 0.001) {
  vec3 q = vObjPos * vec3(9.0, 6.0, 9.0);
  float n = cNoise(q) * 0.6 + cNoise(q * 2.3) * 0.3 + cNoise(q * 5.1) * 0.1;
  float crack = 1.0 - smoothstep(0.0, 0.035 + 0.02 * uHeat, abs(n - 0.5));
  float reach = smoothstep(vObjPos.y - 0.15, vObjPos.y, uHeat * uHeight * 1.15);
  float glow = crack * reach * uHeat;
  totalEmissiveRadiance += vec3(5.0, 1.15, 0.22) * glow + vec3(0.6, 0.08, 0.02) * uHeat * reach * 0.35;
}
if (uGlow > 0.001) {
  float rim = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 2.6);
  totalEmissiveRadiance += vec3(2.4, 1.55, 0.6) * rim * uGlow;
}`);
  };
}

const PALETTE: Record<Color, THREE.MeshPhysicalMaterialParameters> = {
  w: { color: new THREE.Color("#efe2c4"), roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.22, sheen: 0.25, sheenColor: new THREE.Color("#fff2d8"), sheenRoughness: 0.5 },
  b: { color: new THREE.Color("#18221d"), roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.1, specularIntensity: 0.9 },
};

const BUILDERS: Record<PieceKind, () => THREE.BufferGeometry> = { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };
const COLLAR: Record<PieceKind, [number, number]> = {
  p: [0.152, 0.462], r: [0.262, 0.7], n: [0.25, 0.192], b: [0.18, 0.64], q: [0.205, 0.81], k: [0.215, 0.89],
};

let geometryCache: Map<PieceKind, THREE.BufferGeometry> | null = null;

export function createPieceFactory(): PieceFactory {
  if (!geometryCache) {
    geometryCache = new Map();
    (Object.keys(BUILDERS) as PieceKind[]).forEach((kind) => {
      const g = BUILDERS[kind]();
      g.computeBoundingSphere();
      geometryCache!.set(kind, g);
    });
  }
  const geometries = geometryCache;
  const rings = new Map<PieceKind, THREE.BufferGeometry>();
  (Object.keys(COLLAR) as PieceKind[]).forEach((kind) => {
    const [r, y] = COLLAR[kind];
    const ring = new THREE.TorusGeometry(r, 0.009, 8, 64);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, y, 0);
    rings.set(kind, ring);
  });
  const brass = new THREE.MeshPhysicalMaterial({ color: "#c9a062", metalness: 1, roughness: 0.3, clearcoat: 0.4 });
  const bodies: Record<Color, THREE.MeshPhysicalMaterial> = {
    w: new THREE.MeshPhysicalMaterial(PALETTE.w),
    b: new THREE.MeshPhysicalMaterial(PALETTE.b),
  };
  const owned: THREE.Material[] = [];

  return {
    create(kind, color) {
      const uniforms: FxUniforms = {
        uGlow: { value: 0 }, uHeat: { value: 0 }, uDim: { value: 0 }, uHeight: { value: PIECE_METRICS[kind].height },
      };
      const material = new THREE.MeshPhysicalMaterial(PALETTE[color]);
      installPieceFx(material, uniforms);
      owned.push(material);
      const body = new THREE.Mesh(geometries.get(kind)!, material);
      body.castShadow = true;
      body.receiveShadow = true;
      const ring = new THREE.Mesh(rings.get(kind)!, brass);
      ring.castShadow = false;
      const group = new THREE.Group();
      group.add(body, ring);
      group.name = `${color}${kind}`;
      const model: PieceModel = {
        kind, color, object: group,
        setFx(glow, heat, dim) {
          uniforms.uGlow.value = glow;
          uniforms.uHeat.value = heat;
          uniforms.uDim.value = dim;
        },
      };
      return model;
    },
    mergedGeometry(kind) {
      return geometries.get(kind)!;
    },
    bodyMaterial(color) {
      return bodies[color];
    },
    dispose() {
      owned.forEach((m) => m.dispose());
      brass.dispose();
      bodies.w.dispose();
      bodies.b.dispose();
      rings.forEach((g) => g.dispose());
      // Geometri tubuh di-cache tingkat modul dan dipakai ulang antar pembukaan.
    },
  };
}
