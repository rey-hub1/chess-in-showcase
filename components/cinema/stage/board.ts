// Papan, bingkai walnut berlis kuningan, meja, kotak menyala, dan retakan bara.
// Kotak adalah InstancedMesh yang benar-benar naik turun mengikuti gelombang.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Square } from "chess.js";
import { BOARD_HALF, BOARD_THICKNESS, FRAME_WIDTH, TABLE_Y, boardWaveHeight, squareToWorld } from "@/lib/cinema/space";
import type { BoardWave, CrackFx, FxColor, SquareGlow } from "@/lib/cinema/types";
import type { BoardView, QualityLevel } from "./contracts";

const LIGHT = new THREE.Color("#ebecd8");
const DARK = new THREE.Color("#2e5740");
const TILE_DEPTH = 0.12;

export const FX_RGB: Record<FxColor, [number, number, number]> = {
  gold: [3.2, 2.1, 0.75],
  red: [4.2, 0.75, 0.22],
  white: [1.8, 1.75, 1.55],
  green: [0.9, 2.2, 1.2],
};

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Serat kayu halus, abu-abu terang, untuk dikalikan dengan warna kotak. */
function grainTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(512, (ctx, size) => {
    const rand = seeded(11);
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      const y = rand() * size;
      ctx.strokeStyle = `rgba(0,0,0,${0.015 + rand() * 0.05})`;
      ctx.lineWidth = 0.6 + rand() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= size; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.01 + i) * 3 + (rand() - 0.5) * 2);
      ctx.stroke();
    }
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function glowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, (ctx, size) => {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.55, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  });
}

/** Jaringan retakan bercabang, putih di atas hitam; tebal di pusat, menipis ke luar. */
function crackTexture(seed: number): THREE.CanvasTexture {
  return canvasTexture(1024, (ctx, size) => {
    const rand = seeded(seed * 977 + 3);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "#fff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const c = size / 2;
    const branch = (x: number, y: number, angle: number, width: number, length: number, depth: number) => {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x, y);
      let a = angle;
      for (let travelled = 0; travelled < length; travelled += 10) {
        a += (rand() - 0.5) * 0.7;
        x += Math.cos(a) * 10;
        y += Math.sin(a) * 10;
        ctx.lineTo(x, y);
        if (depth < 3 && rand() < 0.06) {
          ctx.stroke();
          branch(x, y, a + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.7), width * 0.6, (length - travelled) * 0.6, depth + 1);
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(x, y);
        }
        width = Math.max(0.8, width * 0.985);
        ctx.lineWidth = width;
      }
      ctx.stroke();
    };
    const arms = 7 + Math.floor(rand() * 3);
    for (let i = 0; i < arms; i++) {
      branch(c, c, (i / arms) * Math.PI * 2 + rand() * 0.6, 7, 260 + rand() * 200, 0);
    }
    // Kawah kecil di pusat.
    const g = ctx.createRadialGradient(c, c, 0, c, c, 70);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(c - 70, c - 70, 140, 140);
  });
}

function coordinateTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(2048, (ctx, size) => {
    ctx.clearRect(0, 0, size, size);
    const span = 2 * (BOARD_HALF + FRAME_WIDTH);
    const px = size / span;
    const toPx = (v: number) => (v + span / 2) * px;
    ctx.fillStyle = "#fff";
    ctx.font = `600 ${Math.round(px * 0.26)}px "Iowan Old Style", "Palatino Linotype", Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const edge = BOARD_HALF + FRAME_WIDTH * 0.5;
    for (let i = 0; i < 8; i++) {
      const file = "abcdefgh"[i];
      const x = toPx(i - 3.5);
      ctx.fillText(file, x, toPx(edge));
      ctx.save();
      ctx.translate(x, toPx(-edge));
      ctx.rotate(Math.PI);
      ctx.fillText(file, 0, 0);
      ctx.restore();
      const rank = String(i + 1);
      const z = toPx(3.5 - i);
      ctx.fillText(rank, toPx(-edge), z);
      ctx.save();
      ctx.translate(toPx(edge), z);
      ctx.rotate(Math.PI);
      ctx.fillText(rank, 0, 0);
      ctx.restore();
    }
    // Lis kuningan tipis di dalam bingkai.
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = px * 0.03;
    const inset = toPx(-(BOARD_HALF + 0.08));
    ctx.strokeRect(inset, inset, size - inset * 2, size - inset * 2);
    const outer = toPx(-(BOARD_HALF + FRAME_WIDTH - 0.07));
    ctx.lineWidth = px * 0.015;
    ctx.strokeRect(outer, outer, size - outer * 2, size - outer * 2);
  });
  return tex;
}

const crackMaterial = (map: THREE.Texture) => new THREE.ShaderMaterial({
  uniforms: {
    uMap: { value: map },
    uProgress: { value: 0 },
    uIntensity: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D uMap; uniform float uProgress; uniform float uIntensity;
    varying vec2 vUv;
    void main() {
      float d = length(vUv - 0.5) * 2.0;
      float reveal = 1.0 - smoothstep(uProgress - 0.12, uProgress, d);
      float line = texture2D(uMap, vUv).r;
      float hot = line * reveal * uIntensity;
      vec3 color = mix(vec3(1.6, 0.18, 0.04), vec3(5.5, 1.6, 0.35), line * (1.0 - d));
      gl_FragColor = vec4(color * hot, hot);
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  toneMapped: false,
});

export function createBoard(_options: { quality: QualityLevel }): BoardView {
  const root = new THREE.Group();
  root.name = "board";
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(item: T) => { disposables.push(item); return item; };

  // Kotak.
  const grain = keep(grainTexture());
  const tileGeo = keep(new RoundedBoxGeometry(0.985, TILE_DEPTH, 0.985, 2, 0.018));
  const tileMat = keep(new THREE.MeshPhysicalMaterial({
    map: grain, roughness: 0.32, clearcoat: 0.85, clearcoatRoughness: 0.12, color: "#ffffff",
  }));
  const tiles = new THREE.InstancedMesh(tileGeo, tileMat, 64);
  tiles.receiveShadow = true;
  tiles.castShadow = false;
  const squares: { square: Square; x: number; z: number }[] = [];
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  for (let i = 0; i < 64; i++) {
    const square = ("abcdefgh"[i % 8] + String(Math.floor(i / 8) + 1)) as Square;
    const { x, z } = squareToWorld(square);
    squares.push({ square, x, z });
    const dark = (i % 8 + Math.floor(i / 8)) % 2 === 0;
    tiles.setColorAt(i, color.copy(dark ? DARK : LIGHT));
    matrix.makeTranslation(x, -TILE_DEPTH / 2, z);
    tiles.setMatrixAt(i, matrix);
  }
  tiles.instanceColor!.needsUpdate = true;
  root.add(tiles);

  // Alas di bawah kotak supaya celah tipis terlihat gelap, bukan tembus.
  const bed = new THREE.Mesh(
    keep(new THREE.BoxGeometry(BOARD_HALF * 2, BOARD_THICKNESS - TILE_DEPTH, BOARD_HALF * 2)),
    keep(new THREE.MeshStandardMaterial({ color: "#0c120f", roughness: 0.9 })),
  );
  bed.position.y = -TILE_DEPTH - (BOARD_THICKNESS - TILE_DEPTH) / 2 + 0.002;
  bed.receiveShadow = true;
  root.add(bed);

  // Bingkai walnut.
  const walnut = keep(new THREE.MeshPhysicalMaterial({ color: "#3a2618", roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.2, map: grain }));
  const outer = BOARD_HALF + FRAME_WIDTH;
  const frameShape = new THREE.Shape();
  frameShape.moveTo(-outer, -outer);
  frameShape.lineTo(outer, -outer);
  frameShape.lineTo(outer, outer);
  frameShape.lineTo(-outer, outer);
  frameShape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-BOARD_HALF, -BOARD_HALF);
  hole.lineTo(-BOARD_HALF, BOARD_HALF);
  hole.lineTo(BOARD_HALF, BOARD_HALF);
  hole.lineTo(BOARD_HALF, -BOARD_HALF);
  hole.closePath();
  frameShape.holes.push(hole);
  const frameGeo = keep(new THREE.ExtrudeGeometry(frameShape, {
    depth: BOARD_THICKNESS - 0.03, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 3,
  }));
  frameGeo.rotateX(-Math.PI / 2);
  frameGeo.translate(0, TABLE_Y + 0.01, 0);
  const frame = new THREE.Mesh(frameGeo, walnut);
  frame.receiveShadow = true;
  frame.castShadow = true;
  root.add(frame);

  // Koordinat dan lis kuningan sebagai decal logam di atas bingkai.
  const coords = keep(coordinateTexture());
  const coordMat = keep(new THREE.MeshPhysicalMaterial({
    color: "#d8b273", metalness: 1, roughness: 0.28, alphaMap: coords, transparent: true, depthWrite: false,
  }));
  const coordPlane = new THREE.Mesh(keep(new THREE.PlaneGeometry(outer * 2, outer * 2)), coordMat);
  coordPlane.rotation.x = -Math.PI / 2;
  coordPlane.position.y = 0.012;
  root.add(coordPlane);

  // Meja.
  const table = new THREE.Mesh(
    keep(new THREE.CircleGeometry(40, 64)),
    keep(new THREE.MeshPhysicalMaterial({ color: "#0f1813", roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.5 })),
  );
  table.rotation.x = -Math.PI / 2;
  table.position.y = TABLE_Y;
  table.receiveShadow = true;
  root.add(table);

  // Kotak menyala.
  const glowMat = keep(new THREE.MeshBasicMaterial({
    map: keep(glowTexture()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  const glowGeo = keep(new THREE.PlaneGeometry(1.25, 1.25));
  glowGeo.rotateX(-Math.PI / 2);
  const glows = new THREE.InstancedMesh(glowGeo, glowMat, 12);
  glows.count = 0;
  glows.frustumCulled = false;
  glows.renderOrder = 2;
  root.add(glows);

  // Retakan.
  const crackTextures = new Map<number, THREE.CanvasTexture>();
  const crackMat = keep(crackMaterial(new THREE.Texture()));
  const crack = new THREE.Mesh(keep(new THREE.PlaneGeometry(5.5, 5.5)), crackMat);
  crack.rotation.x = -Math.PI / 2;
  crack.visible = false;
  crack.renderOrder = 3;
  root.add(crack);

  let lastWaveKey = "";
  const heights = new Float32Array(64);

  return {
    object: root,
    update(waves: readonly BoardWave[], glowList: readonly SquareGlow[], cracks: CrackFx | null) {
      const waveKey = waves.length ? waves.map((w) => w.age.toFixed(4)).join(",") : "";
      if (waveKey !== lastWaveKey) {
        lastWaveKey = waveKey;
        for (let i = 0; i < 64; i++) {
          const s = squares[i];
          heights[i] = waves.length ? boardWaveHeight(waves, s.x, s.z) : 0;
          matrix.makeTranslation(s.x, -TILE_DEPTH / 2 + heights[i], s.z);
          tiles.setMatrixAt(i, matrix);
        }
        tiles.instanceMatrix.needsUpdate = true;
      }

      let n = 0;
      for (const glow of glowList) {
        if (glow.intensity <= 0.002 || n >= 12) continue;
        const { x, z } = squareToWorld(glow.square);
        const h = waves.length ? boardWaveHeight(waves, x, z) : 0;
        matrix.makeTranslation(x, h + 0.006, z);
        glows.setMatrixAt(n, matrix);
        const [r, g, b] = FX_RGB[glow.color];
        glows.setColorAt(n, color.setRGB(r * glow.intensity, g * glow.intensity, b * glow.intensity));
        n++;
      }
      glows.count = n;
      if (n) {
        glows.instanceMatrix.needsUpdate = true;
        if (glows.instanceColor) glows.instanceColor.needsUpdate = true;
      }

      if (cracks && cracks.progress > 0.001 && cracks.intensity > 0.001) {
        let tex = crackTextures.get(cracks.seed);
        if (!tex) {
          tex = crackTexture(cracks.seed);
          crackTextures.set(cracks.seed, tex);
        }
        crackMat.uniforms.uMap.value = tex;
        crackMat.uniforms.uProgress.value = cracks.progress;
        crackMat.uniforms.uIntensity.value = cracks.intensity;
        crack.position.set(cracks.x, (waves.length ? boardWaveHeight(waves, cracks.x, cracks.z) : 0) + 0.004, cracks.z);
        crack.visible = true;
      } else {
        crack.visible = false;
      }
    },
    renderReflection() {
      // Kilap papan datang dari clearcoat dan peta lingkungan; pantulan planar sengaja tidak dipakai.
    },
    setQuality() {},
    dispose() {
      disposables.forEach((d) => d.dispose());
      crackTextures.forEach((t) => t.dispose());
      tiles.dispose();
      glows.dispose();
    },
  };
}
