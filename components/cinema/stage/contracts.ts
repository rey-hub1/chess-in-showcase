// Kontrak antar modul stage WebGL. Modul seni (board, pieces, lighting) dan
// modul panggung (stage, fx, post) hanya saling kenal lewat antarmuka ini.

import type * as THREE from "three";
import type {
  BoardWave, CinemaGame, Color, CrackFx, FrameState, FxState, PieceKind, SquareGlow,
} from "@/lib/cinema/types";

export type QualityLevel = "high" | "medium" | "low";

/** Satu bidak di adegan. Titik pangkal di tengah alas, +y ke atas, depan menghadap -z. */
export interface PieceModel {
  readonly kind: PieceKind;
  readonly color: Color;
  readonly object: THREE.Group;
  /** glow = pinggiran emas, heat = retak bara, dim = digelapkan. Semua 0..1. */
  setFx(glow: number, heat: number, dim: number): void;
}

export interface PieceFactory {
  /** Material per model boleh dibuat sendiri, geometri wajib dipakai bersama. */
  create(kind: PieceKind, color: Color): PieceModel;
  /** Seluruh bagian bidak digabung jadi satu geometri (position, normal, uv), untuk ghost dan pecahan. */
  mergedGeometry(kind: PieceKind): THREE.BufferGeometry;
  /** Material tubuh dasar, untuk pecahan. */
  bodyMaterial(color: Color): THREE.Material;
  dispose(): void;
}

export interface BoardView {
  readonly object: THREE.Object3D;
  /** Terapkan gelombang, kotak menyala, dan retakan untuk frame ini. timeSeconds = t timeline. */
  update(
    waves: readonly BoardWave[],
    glows: readonly SquareGlow[],
    cracks: CrackFx | null,
    timeSeconds: number,
  ): void;
  /**
   * Render pantulan planar papan untuk kamera ini. Dipanggil stage tepat sebelum
   * render utama. Pada kualitas "low" boleh tidak melakukan apa-apa.
   */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setQuality(quality: QualityLevel): void;
  dispose(): void;
}

export interface LightingRig {
  readonly object: THREE.Object3D;
  /** PMREM untuk scene.environment. */
  readonly environment: THREE.Texture;
  /** Terapkan keyLight, rimLight, ambient, kingLight, winnerLight. Mengatur scene.environmentIntensity sendiri. */
  update(fx: FxState, scene: THREE.Scene): void;
  setQuality(quality: QualityLevel): void;
  dispose(): void;
}

export interface StageStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  quality: QualityLevel;
  dpr: number;
  frames: number;
}

export interface CinemaStage {
  render(frame: FrameState): void;
  /** Ukuran CSS piksel dan device pixel ratio yang diminta. */
  resize(width: number, height: number, dpr: number): void;
  /** "auto" menurunkan kualitas saat frame lambat; nilai tetap mematikan penyesuaian. */
  setQuality(quality: QualityLevel | "auto"): void;
  stats(): StageStats;
  dispose(): void;
}

/**
 * Diekspor components/cinema/stage/stage.ts:
 *   createStage(canvas, game, options) -> Promise<CinemaStage>
 * Melempar Error bila WebGL2 tidak tersedia.
 */
export type CreateStage = (
  canvas: HTMLCanvasElement,
  game: CinemaGame,
  options?: { quality?: QualityLevel | "auto" },
) => Promise<CinemaStage>;

/**
 * Pabrik modul seni:
 *   pieces.ts   -> createPieceFactory(): PieceFactory
 *   board.ts    -> createBoard(options: { quality: QualityLevel }): BoardView
 *   lighting.ts -> createLighting(renderer, options: { quality: QualityLevel }): LightingRig
 */
export type CreatePieceFactory = () => PieceFactory;
export type CreateBoard = (options: { quality: QualityLevel }) => BoardView;
export type CreateLighting = (renderer: THREE.WebGLRenderer, options: { quality: QualityLevel }) => LightingRig;
