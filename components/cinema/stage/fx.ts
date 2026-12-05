// Efek film yang semuanya tertutup terhadap waktu: partikel dihitung di shader
// dari umur dan benih, pecahan raja dari lintasan balistik yang dihitung sekali.

import * as THREE from "three";
import { BOARD_HALF, FRAME_WIDTH, TABLE_Y } from "@/lib/cinema/space";
import type { Burst, FxState, Ghost, PieceKind, ShatterFx } from "@/lib/cinema/types";
import { FX_RGB } from "./board";
import type { PieceFactory } from "./contracts";

const PARTICLES = 220;
const BURST_SLOTS = 12;

const NOISE_GLSL = /* glsl */ `
float h1(float n) { return fract(sin(n) * 43758.5453123); }
vec3 h3(float n) { return vec3(h1(n), h1(n + 17.17), h1(n + 41.31)); }`;

/* -------------------------------------------------------------------------- */
/* Partikel burst                                                             */
/* -------------------------------------------------------------------------- */

function burstMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAge: { value: 0 }, uLife: { value: 1 }, uStrength: { value: 1 }, uSeed: { value: 0 },
      uOrigin: { value: new THREE.Vector3() }, uKind: { value: 0 }, uScale: { value: 600 }, uCount: { value: 220 },
    },
    vertexShader: /* glsl */ `
      attribute float aIndex;
      uniform float uAge, uLife, uStrength, uSeed, uKind, uScale, uCount;
      uniform vec3 uOrigin;
      varying float vAlpha;
      varying vec3 vColor;
      ${NOISE_GLSL}
      void main() {
        float n = aIndex * 7.13 + uSeed * 13.7;
        vec3 r = h3(n);
        float a = r.x * 6.2831853;
        float life = uLife * (0.55 + 0.45 * r.z);
        float k = clamp(uAge / life, 0.0, 1.0);
        vec3 p = uOrigin;
        float size;
        if (uKind < 0.5) {
          // debu: menyebar mendatar, melambat, naik pelan
          float speed = (0.6 + 1.8 * r.y) * uStrength;
          float travel = speed * (1.0 - exp(-uAge * 2.2)) / 2.2;
          p += vec3(cos(a), 0.0, sin(a)) * travel;
          p.y += (0.05 + 0.5 * r.z) * (1.0 - exp(-uAge * 1.2)) * uStrength;
          size = (0.12 + 0.55 * k) * (0.6 + r.y) * mix(0.6, 1.0, uStrength);
          vAlpha = pow(1.0 - k, 1.6) * 0.32 * smoothstep(0.0, 0.05, uAge);
          vColor = vec3(0.78, 0.7, 0.58) * 0.55;
        } else if (uKind < 1.5) {
          // percikan: cepat, gravitasi, memantul sekali
          float up = 0.35 + 0.65 * r.z;
          vec3 v = vec3(cos(a) * (1.0 - up), up * 1.4, sin(a) * (1.0 - up)) * (3.0 + 4.5 * r.y) * uStrength;
          p += v * uAge + vec3(0.0, -5.5, 0.0) * uAge * uAge;
          p.y = abs(p.y);
          size = 0.05 + 0.04 * r.y;
          vAlpha = (1.0 - k) * (1.0 - k);
          vColor = mix(vec3(4.0, 2.4, 0.8), vec3(3.0, 0.9, 0.25), k);
        } else {
          // bara: naik dengan turbulensi, berkedip
          vec3 v = (r - 0.5) * vec3(2.2, 0.0, 2.2) * uStrength;
          p += v * uAge + vec3(0.0, 0.55 + 0.6 * r.y, 0.0) * uAge;
          p.x += sin(uAge * 2.7 + n) * 0.12 * uAge;
          p.z += cos(uAge * 2.3 + n * 1.3) * 0.12 * uAge;
          size = 0.035 + 0.05 * r.z;
          vAlpha = (1.0 - k) * (0.55 + 0.45 * sin(uAge * 18.0 + n * 3.0));
          vColor = mix(vec3(4.5, 1.3, 0.25), vec3(1.2, 0.2, 0.05), k);
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aIndex < uCount ? size * uScale / max(-mv.z, 0.05) : 0.0;
        gl_Position = aIndex < uCount ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c) * 2.0;
        float soft = 1.0 - smoothstep(0.2, 1.0, d);
        if (soft <= 0.0) discard;
        gl_FragColor = vec4(vColor, vAlpha * soft);
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}

/* -------------------------------------------------------------------------- */
/* Cincin kejut, ghost, beam                                                  */
/* -------------------------------------------------------------------------- */

function ringMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uRadius: { value: 1 }, uThickness: { value: 0.3 }, uAlpha: { value: 1 }, uColor: { value: new THREE.Vector3(1, 1, 1) } },
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      void main() { vPos = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uRadius, uThickness, uAlpha; uniform vec3 uColor;
      varying vec2 vPos;
      void main() {
        float d = abs(length(vPos) - uRadius) / max(uThickness, 0.001);
        float a = exp(-d * d * 3.0) * uAlpha;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function ghostMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0.4 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAlpha; varying vec3 vN; varying vec3 vV;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float a = uAlpha * (0.25 + 0.75 * rim);
        gl_FragColor = vec4(vec3(3.0, 1.9, 0.7) * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function beamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 1 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.5);
        float flow = 0.65 + 0.35 * sin(vUv.y * 40.0 - uTime * 14.0);
        vec3 color = mix(vec3(3.4, 2.2, 0.7), vec3(4.5, 0.7, 0.2), vUv.y);
        float a = uAlpha * core * flow * smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
        gl_FragColor = vec4(color * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
}

/* -------------------------------------------------------------------------- */
/* Pecahan                                                                    */
/* -------------------------------------------------------------------------- */

interface Flight { t0: number; p0: THREE.Vector3; v: THREE.Vector3 }
interface Shard {
  mesh: THREE.Mesh;
  local: THREE.Vector3;
  radius: number;
  axis: THREE.Vector3;
  spin: number;
  flights: Flight[];
  restAt: number;
  rest: THREE.Vector3;
}

const GRAVITY = 7.5;

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pecah geometri ke kluster Voronoi segitiga. Tiap pecahan berpusat di centroidnya. */
function fracture(geometry: THREE.BufferGeometry, count: number, seed: number) {
  const rand = seeded(seed);
  const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
  const nor = geometry.getAttribute("normal") as THREE.BufferAttribute;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const seeds: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    seeds.push(new THREE.Vector3(
      THREE.MathUtils.lerp(box.min.x, box.max.x, rand()),
      THREE.MathUtils.lerp(box.min.y, box.max.y, Math.pow(rand(), 0.85)),
      THREE.MathUtils.lerp(box.min.z, box.max.z, rand()),
    ));
  }
  const buckets: number[][] = seeds.map(() => []);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let tri = 0; tri < pos.count / 3; tri++) {
    a.fromBufferAttribute(pos, tri * 3);
    b.fromBufferAttribute(pos, tri * 3 + 1);
    c.fromBufferAttribute(pos, tri * 3 + 2);
    const centroid = a.add(b).add(c).multiplyScalar(1 / 3);
    let best = 0;
    let bestD = Infinity;
    seeds.forEach((s, i) => {
      const d = s.distanceToSquared(centroid) * (s.y > 1.25 ? 0.6 : 1);
      if (d < bestD) { bestD = d; best = i; }
    });
    buckets[best].push(tri);
  }
  return buckets.filter((list) => list.length > 0).map((list) => {
    const positions = new Float32Array(list.length * 9);
    const normals = new Float32Array(list.length * 9);
    const center = new THREE.Vector3();
    list.forEach((tri, i) => {
      for (let k = 0; k < 3; k++) {
        const v = tri * 3 + k;
        positions.set([pos.getX(v), pos.getY(v), pos.getZ(v)], i * 9 + k * 3);
        normals.set([nor.getX(v), nor.getY(v), nor.getZ(v)], i * 9 + k * 3);
        center.x += pos.getX(v);
        center.y += pos.getY(v);
        center.z += pos.getZ(v);
      }
    });
    center.multiplyScalar(1 / (list.length * 3));
    let radius = 0;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] -= center.x;
      positions[i + 1] -= center.y;
      positions[i + 2] -= center.z;
      radius = Math.max(radius, Math.hypot(positions[i], positions[i + 1], positions[i + 2]));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    return { geometry: g, center, radius };
  });
}

function floorAt(x: number, z: number): number {
  const edge = BOARD_HALF + FRAME_WIDTH;
  return Math.abs(x) < edge && Math.abs(z) < edge ? 0 : TABLE_Y;
}

/* -------------------------------------------------------------------------- */
/* Rig efek                                                                   */
/* -------------------------------------------------------------------------- */

export interface FxRig {
  readonly object: THREE.Object3D;
  update(fx: FxState, t: number, camera: THREE.PerspectiveCamera, viewportHeight: number): void;
  dispose(): void;
}

export function createFx(factory: PieceFactory): FxRig {
  const root = new THREE.Group();
  root.name = "fx";
  const owned: { dispose(): void }[] = [];

  // Burst.
  const pointGeo = new THREE.BufferGeometry();
  const index = new Float32Array(PARTICLES);
  for (let i = 0; i < PARTICLES; i++) index[i] = i;
  pointGeo.setAttribute("aIndex", new THREE.BufferAttribute(index, 1));
  pointGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
  owned.push(pointGeo);
  const slots: { points: THREE.Points; material: THREE.ShaderMaterial }[] = [];
  for (let i = 0; i < BURST_SLOTS; i++) {
    const material = burstMaterial();
    const points = new THREE.Points(pointGeo, material);
    points.frustumCulled = false;
    points.visible = false;
    points.renderOrder = 5;
    root.add(points);
    owned.push(material);
    slots.push({ points, material });
  }

  // Cincin kejut.
  const ringGeo = new THREE.PlaneGeometry(2, 2);
  ringGeo.rotateX(-Math.PI / 2);
  owned.push(ringGeo);
  const rings = Array.from({ length: 3 }, () => {
    const material = ringMaterial();
    owned.push(material);
    const mesh = new THREE.Mesh(ringGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 4;
    root.add(mesh);
    return mesh;
  });

  // Ghost.
  const ghosts = Array.from({ length: 8 }, () => {
    const material = ghostMaterial();
    owned.push(material);
    const mesh = new THREE.Mesh(factory.mergedGeometry("p"), material);
    mesh.visible = false;
    mesh.renderOrder = 6;
    root.add(mesh);
    return mesh;
  });

  // Beam.
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
  beamGeo.translate(0, 0.5, 0);
  owned.push(beamGeo);
  const beams = Array.from({ length: 4 }, () => {
    const material = beamMaterial();
    owned.push(material);
    const mesh = new THREE.Mesh(beamGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 6;
    root.add(mesh);
    return mesh;
  });

  // Debu udara di cahaya kunci.
  const MOTES = 360;
  const moteGeo = new THREE.BufferGeometry();
  const motePos = new Float32Array(MOTES * 3);
  const moteRand = seeded(7);
  for (let i = 0; i < MOTES; i++) {
    motePos.set([(moteRand() - 0.5) * 12, moteRand() * 6, (moteRand() - 0.5) * 12], i * 3);
  }
  moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
  owned.push(moteGeo);
  const moteMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uLight: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uTime, uScale, uLight; varying float vA;
      void main() {
        vec3 p = position;
        float ph = position.x * 3.1 + position.z * 1.7;
        p += vec3(sin(uTime * 0.13 + ph), sin(uTime * 0.09 + ph * 1.3) * 0.6, cos(uTime * 0.11 + ph)) * 0.6;
        p.y = mod(p.y + uTime * 0.04, 6.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = 0.022 * uScale / max(-mv.z, 0.1);
        float cone = 1.0 - smoothstep(2.0, 6.5, length(p.xz - vec2(1.0, 2.0) * (p.y / 13.0)));
        vA = cone * uLight * (0.4 + 0.6 * sin(uTime * 0.7 + ph * 5.0) * 0.5 + 0.3);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = (1.0 - d) * vA * 0.5; if (a <= 0.0) discard; gl_FragColor = vec4(vec3(1.3, 1.15, 0.9) * a, a); }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  owned.push(moteMat);
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  root.add(motes);

  // Pecahan, dibuat malas saat pertama kali diperlukan.
  let shardSet: { key: string; shards: Shard[]; group: THREE.Group; material: THREE.MeshPhysicalMaterial; heat: { value: number } } | null = null;

  function buildShards(s: ShatterFx) {
    const key = `${s.seed}:${s.kind}:${s.color}:${s.position.map((v) => v.toFixed(3)).join(",")}`;
    if (shardSet?.key === key) return shardSet;
    disposeShards();
    const rand = seeded(s.seed);
    const heat = { value: 1 };
    const base = factory.bodyMaterial(s.color) as THREE.MeshPhysicalMaterial;
    const material = base.clone();
    material.side = THREE.DoubleSide;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uShardHeat = heat;
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uShardHeat;")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
if (!gl_FrontFacing) totalEmissiveRadiance += vec3(4.0, 1.0, 0.18) * uShardHeat;
else totalEmissiveRadiance += vec3(1.2, 0.25, 0.05) * uShardHeat * 0.25;`);
    };
    material.customProgramCacheKey = () => "cinema-shard";
    const group = new THREE.Group();
    const q = new THREE.Quaternion(...s.rotation);
    const origin = new THREE.Vector3(...s.position);
    const impulse = new THREE.Vector3(...s.impulse);
    const pieces = fracture(factory.mergedGeometry(s.kind), 30, s.seed);
    const shards: Shard[] = pieces.map(({ geometry, center, radius }) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      group.add(mesh);
      const world = center.clone().applyQuaternion(q).add(origin);
      const outward = world.clone().sub(origin).setY(0).normalize();
      const v = outward.multiplyScalar(0.8 + rand() * 1.8)
        .add(impulse.clone().multiplyScalar(0.6 + rand() * 1.2))
        .add(new THREE.Vector3(0, 1.2 + rand() * 2.4, 0));
      // Lintasan dengan pantulan, dihitung sekali.
      const flights: Flight[] = [];
      let p0 = world.clone();
      let vel = v.clone();
      let t0 = 0;
      let restAt = Infinity;
      let rest = p0.clone();
      const margin = Math.max(0.02, radius * 0.35);
      for (let bounce = 0; bounce < 5; bounce++) {
        flights.push({ t0, p0: p0.clone(), v: vel.clone() });
        // Waktu menyentuh lantai: p0.y + vy t - g/2 t² = floor + margin. Lantai diperkirakan dari titik jatuh.
        let floor = 0;
        let tHit = 0;
        for (let pass = 0; pass < 2; pass++) {
          const dy = p0.y - (floor + margin);
          tHit = (vel.y + Math.sqrt(Math.max(0, vel.y * vel.y + 2 * GRAVITY * dy))) / GRAVITY;
          floor = floorAt(p0.x + vel.x * tHit, p0.z + vel.z * tHit);
        }
        const hit = new THREE.Vector3(p0.x + vel.x * tHit, floor + margin, p0.z + vel.z * tHit);
        const vy = vel.y - GRAVITY * tHit;
        t0 += tHit;
        p0 = hit;
        vel = new THREE.Vector3(vel.x * 0.55, -vy * 0.32, vel.z * 0.55);
        if (Math.abs(vel.y) < 0.35 || bounce === 4) { restAt = t0; rest = hit; break; }
      }
      return {
        mesh, local: center, radius,
        axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
        spin: 4 + rand() * 9,
        flights, restAt, rest,
      };
    });
    root.add(group);
    shardSet = { key, shards, group, material, heat };
    return shardSet;
  }

  function disposeShards() {
    if (!shardSet) return;
    root.remove(shardSet.group);
    shardSet.shards.forEach((s) => s.mesh.geometry.dispose());
    shardSet.material.dispose();
    shardSet = null;
  }

  const tmpQ = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  function applyGhost(mesh: THREE.Mesh, ghost: Ghost) {
    mesh.geometry = factory.mergedGeometry(ghost.kind as PieceKind);
    mesh.position.set(...ghost.position);
    mesh.quaternion.set(...ghost.rotation);
    mesh.scale.set(...ghost.scale);
    (mesh.material as THREE.ShaderMaterial).uniforms.uAlpha.value = ghost.alpha;
    mesh.visible = ghost.alpha > 0.002;
  }

  return {
    object: root,
    update(fx, t, camera, viewportHeight) {
      const scale = viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));

      // Burst: slot dipilih stabil dari id agar partikel tidak melompat saat daftar berubah.
      const used = new Set<number>();
      const assign = (burst: Burst) => {
        let h = 0;
        for (let i = 0; i < burst.id.length; i++) h = (h * 31 + burst.id.charCodeAt(i)) >>> 0;
        for (let k = 0; k < BURST_SLOTS; k++) {
          const slot = (h + k) % BURST_SLOTS;
          if (!used.has(slot)) { used.add(slot); return slot; }
        }
        return -1;
      };
      for (const burst of fx.bursts) {
        const slotIndex = assign(burst);
        if (slotIndex < 0) continue;
        const { points, material } = slots[slotIndex];
        const u = material.uniforms;
        u.uAge.value = burst.age;
        u.uLife.value = burst.life;
        u.uStrength.value = burst.strength;
        u.uSeed.value = burst.seed;
        u.uOrigin.value.set(...burst.origin);
        u.uKind.value = burst.kind === "dust" ? 0 : burst.kind === "sparks" ? 1 : 2;
        u.uScale.value = scale;
        material.blending = burst.kind === "dust" ? THREE.NormalBlending : THREE.AdditiveBlending;
        const count = Math.round(PARTICLES * (burst.kind === "dust" ? 0.5 + 0.5 * burst.strength : burst.strength));
        u.uCount.value = count;
        points.visible = count > 0;
      }
      slots.forEach((slot, i) => { if (!used.has(i)) slot.points.visible = false; });

      rings.forEach((mesh, i) => {
        const ring = fx.shockwaves[i];
        if (!ring) { mesh.visible = false; return; }
        const size = ring.radius + ring.thickness * 2;
        mesh.position.set(ring.x, 0.03, ring.z);
        mesh.scale.set(size, 1, size);
        const u = (mesh.material as THREE.ShaderMaterial).uniforms;
        u.uRadius.value = ring.radius / size;
        u.uThickness.value = ring.thickness / size;
        u.uAlpha.value = ring.alpha;
        u.uColor.value.set(...FX_RGB[ring.color]);
        mesh.visible = ring.alpha > 0.002;
      });

      ghosts.forEach((mesh, i) => {
        const ghost = fx.ghosts[i];
        if (ghost) applyGhost(mesh, ghost);
        else mesh.visible = false;
      });

      beams.forEach((mesh, i) => {
        const beam = fx.beams[i];
        if (!beam || beam.alpha <= 0.002) { mesh.visible = false; return; }
        const from = new THREE.Vector3(...beam.from);
        const to = new THREE.Vector3(...beam.to);
        const dir = to.clone().sub(from);
        const length = dir.length();
        tmpQ.setFromUnitVectors(up, dir.normalize());
        mesh.position.copy(from);
        mesh.quaternion.copy(tmpQ);
        mesh.scale.set(beam.width, length, beam.width);
        const u = (mesh.material as THREE.ShaderMaterial).uniforms;
        u.uAlpha.value = beam.alpha;
        u.uTime.value = t;
        mesh.visible = true;
      });

      moteMat.uniforms.uTime.value = t;
      moteMat.uniforms.uScale.value = scale;
      moteMat.uniforms.uLight.value = fx.keyLight;

      if (fx.shatter) {
        const set = buildShards(fx.shatter);
        set.group.visible = true;
        const age = fx.shatter.age;
        set.heat.value = Math.exp(-age * 0.9);
        const q0 = new THREE.Quaternion(...fx.shatter.rotation);
        for (const s of set.shards) {
          let p: THREE.Vector3;
          if (age >= s.restAt) p = s.rest;
          else {
            let f = s.flights[0];
            for (const flight of s.flights) if (flight.t0 <= age) f = flight;
            const dt = age - f.t0;
            p = new THREE.Vector3(f.p0.x + f.v.x * dt, f.p0.y + f.v.y * dt - 0.5 * GRAVITY * dt * dt, f.p0.z + f.v.z * dt);
          }
          const spinT = Math.min(age, s.restAt === Infinity ? age : s.restAt);
          tmpQ.setFromAxisAngle(s.axis, s.spin * spinT * Math.exp(-spinT * 0.6));
          s.mesh.quaternion.copy(tmpQ).multiply(q0);
          s.mesh.position.copy(p);
        }
      } else if (shardSet) {
        shardSet.group.visible = false;
      }
    },
    dispose() {
      disposeShards();
      owned.forEach((o) => o.dispose());
    },
  };
}

