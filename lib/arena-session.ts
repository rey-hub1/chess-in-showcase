import { Chess } from "chess.js";
import type { DifficultyKey } from "./engine";

const KEY = "chess.in:arena:v1";

export interface ArenaSession {
  moves: string[];
  difficulty: DifficultyKey;
  orientation: "w" | "b";
  previewEnabled: boolean;
}

export function createArenaGame() {
  const game = new Chess();
  game.setHeader("White", "Kamu");
  game.setHeader("Black", "Stockfish 18");
  game.setHeader("Event", "chess.in");
  return game;
}

export function readArenaSession() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.moves) ||
        !["serius", "santai", "brutal"].includes(data.difficulty) ||
        !["w", "b"].includes(data.orientation) || typeof data.previewEnabled !== "boolean") return null;
    // Putar kembali langkah legal agar hak rokade, en passant, dan pengulangan tetap utuh.
    const game = createArenaGame();
    for (const lan of data.moves) {
      if (typeof lan !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lan)) return null;
      const move = game.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
      if (move.lan !== lan) return null;
    }
    return { game, settings: data as ArenaSession };
  } catch {
    return null;
  }
}

export function writeArenaSession(session: ArenaSession): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}
