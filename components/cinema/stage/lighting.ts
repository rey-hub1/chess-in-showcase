// Tata cahaya ruang catur yang temaram: kunci hangat berbayang lembut dari atas,
// rim dingin dari belakang, lingkungan studio prosedural untuk pantulan lacquer.

import * as THREE from "three";
import type { FxState } from "@/lib/cinema/types";
import type { LightingRig, QualityLevel } from "./contracts";

export const SHADOW_MAP_TYPE = THREE.PCFShadowMap;
export const VOID_COLOR = new THREE.Color("#0b1410");

const SHADOW_SIZE: Record<QualityLevel, number> = { high: 2048, medium: 1536, low: 1024 };

/** Studio kecil: kotak gelap dengan beberapa softbox emisif, dijadikan PMREM. */
function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(30, 16, 30), new THREE.MeshBasicMaterial({ color: "#0a110d", side: THREE.BackSide }));
  scene.add(room);
  const panel = (w: number, h: number, color: string, strength: number, pos: [number, number, number], look: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side: THREE.DoubleSide }));
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    scene.add(mesh);
  };
  panel(10, 6, "#ffe6c4", 3.2, [2, 7.5, 4], [0, 0, 0]);
  panel(14, 1.4, "#b8cdfc", 1.8, [0, 4, -12], [0, 2, 0]);
  panel(3, 8, "#ffd9a8", 1.1, [-13, 3, 3], [0, 2, 0]);
  panel(3, 8, "#c4d6ff", 0.8, [13, 3, -2], [0, 2, 0]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.035);
  pmrem.dispose();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return target.texture;
}

export function createLighting(renderer: THREE.WebGLRenderer, options: { quality: QualityLevel }): LightingRig {
  const root = new THREE.Group();
  root.name = "lighting";
  const environment = studioEnvironment(renderer);

  const key = new THREE.SpotLight("#ffe1b6", 900, 40, 0.52, 0.75, 2);
  key.position.set(3.2, 13, 6.5);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(SHADOW_SIZE[options.quality]);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 4;
  key.shadow.camera.near = 6;
  key.shadow.camera.far = 26;
  root.add(key, key.target);

  const rimA = new THREE.DirectionalLight("#a9c2ff", 1.5);
  rimA.position.set(-7, 5, -9);
  const rimB = new THREE.DirectionalLight("#c3d3ff", 1.0);
  rimB.position.set(8, 4, -7);
  const fill = new THREE.HemisphereLight("#2a3a30", "#050807", 0.7);
  root.add(rimA, rimB, fill);

  const kingLight = new THREE.PointLight("#ff3b12", 0, 7, 2);
  const winnerLight = new THREE.PointLight("#ffc56b", 0, 8, 2);
  root.add(kingLight, winnerLight);

  return {
    object: root,
    environment,
    update(fx: FxState, scene: THREE.Scene) {
      key.intensity = 900 * fx.keyLight;
      rimA.intensity = 1.5 * fx.rimLight;
      rimB.intensity = 1.0 * fx.rimLight;
      fill.intensity = 0.7 * fx.ambient;
      scene.environmentIntensity = 0.55 * fx.ambient;
      if (fx.kingLight) {
        kingLight.position.set(...fx.kingLight.position);
        kingLight.intensity = 38 * fx.kingLight.intensity;
      } else kingLight.intensity = 0;
      if (fx.winnerLight) {
        winnerLight.position.set(...fx.winnerLight.position);
        winnerLight.intensity = 9 * fx.winnerLight.intensity;
      } else winnerLight.intensity = 0;
    },
    setQuality(quality: QualityLevel) {
      const size = SHADOW_SIZE[quality];
      if (key.shadow.mapSize.x === size) return;
      key.shadow.mapSize.setScalar(size);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    },
    dispose() {
      environment.dispose();
      key.shadow.map?.dispose();
      key.dispose();
      rimA.dispose();
      rimB.dispose();
      fill.dispose();
      kingLight.dispose();
      winnerLight.dispose();
    },
  };
}
