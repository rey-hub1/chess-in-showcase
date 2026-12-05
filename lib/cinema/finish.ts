// Menyelesaikan partai yang berhenti tanpa skakmat: pemenang dimainkan Stockfish
// kuat, yang kalah Stockfish lemah. Beberapa percobaan, ambil garis mat terpendek.

import { Chess, type Square } from "chess.js";
import { createSideEngine } from "../engine";
import type { MateLine, ParsedGame, PieceKind } from "./types";

const ATTEMPTS = 4;
const MAX_PLIES = 90;
const BUDGET_MS = 9000;
const GOOD_ENOUGH = 24;

const cache = new Map<string, MateLine | null>();

export interface FinishProgress {
  attempt: number;
  attempts: number;
  plies: number;
}

export async function findMateLine(
  game: ParsedGame,
  options: { signal?: AbortSignal; onProgress?: (p: FinishProgress) => void } = {},
): Promise<MateLine | null> {
  const key = `${game.finalFen}|${game.winner}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  if (new Chess(game.finalFen).isGameOver()) return null;

  const engine = createSideEngine();
  const abort = () => engine.dispose();
  options.signal?.addEventListener("abort", abort, { once: true });
  const started = Date.now();
  let best: MateLine | null = null;

  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      if (options.signal?.aborted || Date.now() - started > BUDGET_MS) break;
      const chess = new Chess(game.finalFen);
      const moves: MateLine["moves"] = [];
      const limit = best ? best.moves.length - 1 : MAX_PLIES;
      // Lawan yang kalah makin lemah di percobaan berikutnya agar garisnya pendek.
      const loserSkill = Math.max(0, 4 - attempt);
      while (!chess.isGameOver() && moves.length < limit) {
        if (options.signal?.aborted) return null;
        const strong = chess.turn() === game.winner;
        const reply = await engine.query(chess.fen(), strong
          ? { depth: 14, skill: 20, timeMs: 140 }
          : { depth: 5, skill: loserSkill, timeMs: 35 });
        if (!reply) break;
        try {
          chess.move({ from: reply.from, to: reply.to, promotion: reply.promotion });
        } catch {
          break;
        }
        moves.push({ from: reply.from as Square, to: reply.to as Square, promotion: (reply.promotion as PieceKind | undefined) ?? null });
        options.onProgress?.({ attempt, attempts: ATTEMPTS, plies: moves.length });
      }
      const winnerMated = chess.isCheckmate() && chess.turn() !== game.winner;
      if (winnerMated && (!best || moves.length < best.moves.length)) best = { moves };
      if (best && best.moves.length <= GOOD_ENOUGH) break;
    }
  } finally {
    options.signal?.removeEventListener("abort", abort);
    engine.dispose();
  }

  if (options.signal?.aborted) return null;
  cache.set(key, best);
  return best;
}
