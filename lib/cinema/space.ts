// Tata ruang dunia sinema. Dipakai bersama oleh director dan stage agar
// keduanya sepakat soal letak kotak, ukuran bidak, dan gelombang papan.
//
// Satuan: 1 unit = 1 kotak. Permukaan papan di y = 0.
// Kolom a -> h berjalan pada +x; baris 1 -> 8 berjalan pada -z,
// sehingga putih duduk di sisi +z dan menghadap -z.

import type { Square } from "chess.js";
import type { BoardWave, PieceKind } from "./types";

export const BOARD_HALF = 4;
export const BOARD_THICKNESS = 0.32;
export const FRAME_WIDTH = 0.55;
/** Tinggi permukaan meja tempat papan dan bidak tertangkap berada. */
export const TABLE_Y = -BOARD_THICKNESS;

export interface PieceMetric {
  /** Tinggi total dari alas ke puncak. */
  height: number;
  /** Jari-jari alas; juga jarak sumbu ke lantai saat bidak rebah. */
  baseRadius: number;
  /** Jari-jari kepala; menentukan sudut rebah bidak. */
  headRadius: number;
}

/** Model pada stage wajib mengikuti ukuran ini agar animasi rebah tidak menembus papan. */
export const PIECE_METRICS: Record<PieceKind, PieceMetric> = {
  p: { height: 0.82, baseRadius: 0.3, headRadius: 0.17 },
  r: { height: 1.0, baseRadius: 0.34, headRadius: 0.27 },
  n: { height: 1.12, baseRadius: 0.34, headRadius: 0.2 },
  b: { height: 1.24, baseRadius: 0.34, headRadius: 0.15 },
  q: { height: 1.46, baseRadius: 0.37, headRadius: 0.2 },
  k: { height: 1.6, baseRadius: 0.38, headRadius: 0.18 },
};

export function squareToWorld(square: Square): { x: number; z: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return { x: file - 3.5, z: 3.5 - rank };
}

/**
 * Tinggi permukaan papan di (x, z) akibat gelombang benturan.
 * Dipakai director untuk mengangkat bidak dan stage untuk mengangkat kotak,
 * jadi bidak selalu menumpang tepat di atas kotaknya.
 */
export function boardWaveHeight(waves: readonly BoardWave[], x: number, z: number): number {
  let height = 0;
  for (const wave of waves) {
    const distance = Math.hypot(x - wave.x, z - wave.z);
    const front = wave.age * wave.speed;
    const offset = (distance - front) / wave.width;
    if (Math.abs(offset) > 3) continue;
    const envelope = Math.exp(-offset * offset);
    const damping = Math.exp(-wave.age * wave.decay);
    height += wave.amplitude * envelope * damping * Math.cos(offset * 2.4);
  }
  return height;
}
