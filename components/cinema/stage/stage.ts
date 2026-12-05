// Panggung WebGL: menerima FrameState lalu menggambar. Tidak ada state animasi
// yang menumpuk; frame yang sama selalu menghasilkan gambar yang sama.

import * as THREE from "three";
import { TABLE_Y } from "@/lib/cinema/space";
import type { CinemaGame, FrameState } from "@/lib/cinema/types";
import { createBoard } from "./board";
import type { CinemaStage, PieceModel, QualityLevel, StageStats } from "./contracts";
import { createFx } from "./fx";
import { SHADOW_MAP_TYPE, VOID_COLOR, createLighting } from "./lighting";
import { createPieceFactory } from "./pieces";
import { createPost } from "./post";
import { TITLE_DISTANCE, createTitle } from "./title3d";

const DPR_STEPS = [2, 1.75, 1.5, 1.25, 1];
const LEVELS: QualityLevel[] = ["high", "medium", "low"];

export async function createStage(
  canvas: HTMLCanvasElement,
  game: CinemaGame,
  options: { quality?: QualityLevel | "auto" } = {},
): Promise<CinemaStage> {
  const probe = canvas.getContext("webgl2", { antialias: false, alpha: false });
  if (!probe) throw new Error("WebGL2 tidak tersedia di perangkat ini.");

  const renderer = new THREE.WebGLRenderer({
    canvas, context: probe, antialias: false, alpha: false, stencil: false, powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = SHADOW_MAP_TYPE;
  renderer.toneMapping = THREE.NoToneMapping; // OutputPass yang menerapkan ACES.
  renderer.setClearColor(VOID_COLOR, 1);

  let mode: QualityLevel | "auto" = options.quality ?? "auto";
  let level: QualityLevel = mode === "auto" ? "high" : mode;

  const scene = new THREE.Scene();
  scene.background = VOID_COLOR.clone();
  scene.fog = new THREE.FogExp2(VOID_COLOR.getHex(), 0.038);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 120);
  scene.add(camera);

  const lighting = createLighting(renderer, { quality: level });
  scene.environment = lighting.environment;
  scene.add(lighting.object);
  const board = createBoard({ quality: level });
  scene.add(board.object);
  const factory = createPieceFactory();
  const fx = createFx(factory);
  scene.add(fx.object);
  const title = createTitle();
  scene.add(title.object);
  const post = createPost(renderer, scene, camera, level);

  const models = new Map<number, PieceModel>();
  for (const piece of game.pieces) {
    const model = factory.create(piece.kind, piece.color);
    models.set(piece.id, model);
    scene.add(model.object);
  }

  let cssWidth = 1;
  let cssHeight = 1;
  let requestedDpr = 1;
  let dprIndex = 0;
  let frames = 0;
  let lastFrameAt = 0;
  let avgInterval = 16.7;
  let slowStreak = 0;
  let fastStreak = 0;
  let disposed = false;
  const lookTarget = new THREE.Vector3();

  function effectiveDpr() {
    return Math.min(requestedDpr, mode === "auto" ? DPR_STEPS[dprIndex] : requestedDpr);
  }
  function applySize() {
    const dpr = effectiveDpr();
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssWidth, cssHeight, false);
    post.setSize(cssWidth, cssHeight, dpr);
    camera.aspect = cssWidth / Math.max(cssHeight, 1);
    camera.updateProjectionMatrix();
  }
  function applyLevel(next: QualityLevel) {
    if (next === level) return;
    level = next;
    post.setQuality(next);
    lighting.setQuality(next);
    board.setQuality(next);
    renderer.shadowMap.needsUpdate = true;
  }

  /** Turunkan dpr lalu kualitas saat frame lambat, naikkan lagi perlahan saat lega. */
  function adapt(now: number) {
    if (lastFrameAt) {
      const interval = Math.min(now - lastFrameAt, 250);
      avgInterval = avgInterval * 0.92 + interval * 0.08;
    }
    lastFrameAt = now;
    if (mode !== "auto" || frames < 30) return;
    if (avgInterval > 24) { slowStreak++; fastStreak = 0; } else if (avgInterval < 15) { fastStreak++; slowStreak = 0; } else { slowStreak = 0; fastStreak = 0; }
    if (slowStreak > 45) {
      slowStreak = 0;
      if (DPR_STEPS[dprIndex] > 1 && dprIndex < DPR_STEPS.length - 1 && requestedDpr > DPR_STEPS[dprIndex + 1]) { dprIndex++; applySize(); }
      else if (LEVELS.indexOf(level) < LEVELS.length - 1) applyLevel(LEVELS[LEVELS.indexOf(level) + 1]);
    } else if (fastStreak > 240) {
      fastStreak = 0;
      if (LEVELS.indexOf(level) > 0) applyLevel(LEVELS[LEVELS.indexOf(level) - 1]);
      else if (dprIndex > 0) { dprIndex--; applySize(); }
    }
  }

  return {
    render(frame: FrameState) {
      if (disposed) return;
      adapt(performance.now());
      frames++;
      const pose = frame.camera;

      // Kamera, dengan kompensasi viewport tegak: mundur di sepanjang arah pandang.
      const aspect = cssWidth / Math.max(cssHeight, 1);
      const pull = aspect < 1.25 ? Math.pow(1.25 / aspect, 0.8) : 1;
      lookTarget.set(...pose.target);
      camera.position.set(
        pose.target[0] + (pose.position[0] - pose.target[0]) * pull,
        pose.target[1] + (pose.position[1] - pose.target[1]) * pull,
        pose.target[2] + (pose.position[2] - pose.target[2]) * pull,
      );
      camera.position.y = Math.max(camera.position.y, TABLE_Y + 0.15);
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
      camera.up.set(0, 1, 0);
      camera.lookAt(lookTarget);
      if (pose.roll) camera.rotateZ(pose.roll);
      camera.updateMatrixWorld();

      for (const p of frame.pieces) {
        let model = models.get(p.id)!;
        if (model.kind !== p.kind) {
          scene.remove(model.object);
          model = factory.create(p.kind, p.color);
          models.set(p.id, model);
          scene.add(model.object);
        }
        const o = model.object;
        o.visible = p.visible;
        if (!p.visible) continue;
        o.position.set(...p.position);
        o.quaternion.set(...p.rotation);
        o.scale.set(...p.scale);
        model.setFx(p.glow, p.heat, p.dim);
      }

      lighting.update(frame.fx, scene);
      board.update(frame.fx.boardWaves, frame.fx.squareGlows, frame.fx.cracks, frame.t);
      fx.update(frame.fx, frame.t, camera, cssHeight * effectiveDpr());
      title.update(frame.fx.title3d, camera);

      const focus = pose.focus * pull;
      post.update(frame.t, frame.fx, pose, camera, focus, frame.fx.title3d ? TITLE_DISTANCE + 0.6 : 0);
      board.renderReflection(renderer, scene, camera);
      post.render();
    },
    resize(width, height, dpr) {
      cssWidth = Math.max(1, Math.round(width));
      cssHeight = Math.max(1, Math.round(height));
      requestedDpr = Math.min(Math.max(dpr, 1), 2);
      applySize();
    },
    setQuality(quality) {
      mode = quality;
      if (quality !== "auto") applyLevel(quality);
      dprIndex = 0;
      applySize();
    },
    stats(): StageStats {
      return {
        fps: Math.round(1000 / Math.max(avgInterval, 1)),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        quality: level,
        dpr: effectiveDpr(),
        frames,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      models.forEach((m) => scene.remove(m.object));
      post.dispose();
      title.dispose();
      fx.dispose();
      factory.dispose();
      board.dispose();
      lighting.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
