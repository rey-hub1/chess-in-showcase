// Judul film berupa huruf emas terekstrusi yang menempel pada kamera, jatuh satu per satu.

import * as THREE from "three";
import type { Title3D } from "@/lib/cinema/types";
import { TITLE_CAP_HEIGHT, TITLE_GLYPHS, TITLE_KERNING, TITLE_UNITS_PER_EM } from "./titleGlyphs";

/** Jarak judul dari kamera; DOF tidak mengaburkan apa pun yang lebih dekat dari ini + sedikit. */
export const TITLE_DISTANCE = 2.4;

function glyphShapes(path: string): THREE.Shape[] {
  const shapePath = new THREE.ShapePath();
  const tokens = path.match(/[MLQCZ]|-?\d+(?:\.\d+)?/g) ?? [];
  let i = 0;
  const num = () => Number(tokens[i++]) / TITLE_UNITS_PER_EM;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M") shapePath.moveTo(num(), num());
    else if (cmd === "L") shapePath.lineTo(num(), num());
    else if (cmd === "Q") { const a = num(); const b = num(); const c = num(); const d = num(); shapePath.quadraticCurveTo(a, b, c, d); }
    else if (cmd === "C") { const a = num(); const b = num(); const c = num(); const d = num(); const e = num(); const f = num(); shapePath.bezierCurveTo(a, b, c, d, e, f); }
    else if (cmd === "Z") shapePath.currentPath?.closePath();
  }
  return shapePath.toShapes();
}

interface Word {
  group: THREE.Group;
  letters: THREE.Mesh[];
  width: number;
}

export interface TitleRig {
  readonly object: THREE.Group;
  update(title: Title3D | null, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

export function createTitle(): TitleRig {
  const root = new THREE.Group();
  root.name = "title3d";
  const material = new THREE.MeshPhysicalMaterial({
    color: "#d9b06a", metalness: 1, roughness: 0.26, clearcoat: 0.6, clearcoatRoughness: 0.2, fog: false,
    emissive: new THREE.Color("#3a2408"),
  });
  const shine = new THREE.PointLight("#fff1cf", 0, 3, 1.5);
  root.add(shine);
  const geometries = new Map<string, THREE.ExtrudeGeometry>();
  const words = new Map<string, Word>();

  function letterGeometry(char: string): THREE.ExtrudeGeometry {
    let g = geometries.get(char);
    if (g) return g;
    const glyph = TITLE_GLYPHS[char];
    g = new THREE.ExtrudeGeometry(glyph ? glyphShapes(glyph.path) : [], {
      depth: 0.13, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.012, bevelSegments: 3, curveSegments: 8,
    });
    g.computeBoundingBox();
    geometries.set(char, g);
    return g;
  }

  function word(text: string): Word {
    let w = words.get(text);
    if (w) return w;
    const group = new THREE.Group();
    const letters: THREE.Mesh[] = [];
    let x = 0;
    [...text].forEach((char, i) => {
      const geometry = letterGeometry(char);
      const mesh = new THREE.Mesh(geometry, material);
      const advance = (TITLE_GLYPHS[char]?.advance ?? 600) / TITLE_UNITS_PER_EM;
      mesh.userData.x = x + advance / 2;
      mesh.userData.half = advance / 2;
      geometry.translate(0, 0, 0);
      group.add(mesh);
      letters.push(mesh);
      const kern = TITLE_KERNING[text.slice(i, i + 2)] ?? 0;
      x += advance + kern / TITLE_UNITS_PER_EM + 0.04;
    });
    const width = x - 0.04;
    letters.forEach((mesh) => { mesh.userData.x -= width / 2; });
    w = { group, letters, width };
    words.set(text, w);
    return w;
  }

  return {
    object: root,
    update(title, camera) {
      words.forEach((w) => { w.group.visible = false; });
      if (!title) { shine.intensity = 0; return; }
      const w = word(title.text);
      if (!w.group.parent) root.add(w.group);
      w.group.visible = true;

      // Tempel di depan kamera, lebar disesuaikan dengan viewport.
      const height = 2 * TITLE_DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const width = height * camera.aspect;
      const share = camera.aspect < 1 ? 0.86 : 0.62;
      const scale = Math.min((width * share) / w.width, (height * 0.2) / (TITLE_CAP_HEIGHT / TITLE_UNITS_PER_EM));
      root.position.copy(camera.position);
      root.quaternion.copy(camera.quaternion);
      root.updateMatrixWorld();
      w.group.position.set(0, height * (camera.aspect < 1 ? 0.2 : 0.17), -TITLE_DISTANCE);
      w.group.scale.setScalar(scale);
      const capHalf = TITLE_CAP_HEIGHT / TITLE_UNITS_PER_EM / 2;
      w.letters.forEach((mesh, i) => {
        const p = title.letters[i] ?? 0;
        mesh.visible = p > 0.001;
        const fall = 1 - p;
        mesh.position.set(mesh.userData.x - mesh.userData.half, -capHalf + fall * 1.6, -0.065);
        mesh.rotation.set(-fall * 0.9, 0, 0);
      });
      // Kilau: titik cahaya menyapu dari kiri ke kanan.
      const sweep = title.shine;
      shine.position.set(((sweep - 0.5) * w.width * 1.2) * scale, w.group.position.y + 0.1 * scale, -TITLE_DISTANCE + 0.45);
      shine.intensity = Math.sin(Math.PI * sweep) * 6;
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      material.dispose();
      shine.dispose();
    },
  };
}
