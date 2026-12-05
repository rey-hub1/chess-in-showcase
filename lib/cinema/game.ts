// Mengubah ParsedGame (+ lanjutan engine opsional) menjadi CinemaGame:
// bidak fisik dengan id stabil dan rincian tiap ply.

import { Chess, type Square } from "chess.js";
import type {
  CinemaGame, CinemaPiece, CinemaPly, Color, MateLine, ParsedGame, ParsedMove, PieceKind, StopReason,
} from "./types";

const STOP_VERB: Record<StopReason, string> = {
  resignation: "menyerah",
  timeout: "kehabisan waktu",
  abandon: "meninggalkan partai",
  unknown: "berhenti",
};

export function stopVerb(reason: StopReason | null): string {
  return STOP_VERB[reason ?? "unknown"];
}

/** Label langkah seperti "20. Bb2" atau "19... Rxe8". */
export function plyLabel(ply: Pick<CinemaPly, "moveNumber" | "color" | "san">): string {
  return `${ply.moveNumber}${ply.color === "w" ? "." : "..."} ${ply.san}`;
}

export function buildCinemaGame(
  parsed: ParsedGame,
  mateLine: MateLine | null,
  options: { engineFailed?: boolean } = {},
): CinemaGame {
  const chess = new Chess(parsed.startFen);
  const pieces: CinemaPiece[] = [];
  const at = new Map<Square, number>();
  chess.board().forEach((row) => row.forEach((cell) => {
    if (!cell) return;
    const id = pieces.length;
    pieces.push({ id, color: cell.color, kind: cell.type as PieceKind, square: cell.square });
    at.set(cell.square, id);
  }));

  const plies: CinemaPly[] = [];
  const extension = parsed.finalStatus === "no-mate" && mateLine ? mateLine.moves : [];
  const all: { move: ParsedMove; origin: "game" | "engine" }[] = [
    ...parsed.moves.map((move) => ({ move, origin: "game" as const })),
    ...extension.map((move) => ({ move, origin: "engine" as const })),
  ];

  for (const { move, origin } of all) {
    const moveNumber = Number(chess.fen().split(" ")[5]);
    const result = chess.move({ from: move.from, to: move.to, promotion: move.promotion ?? undefined });
    const pieceId = at.get(result.from)!;
    let capturedId: number | null = null;
    let capturedSquare: Square | null = null;
    if (result.captured) {
      capturedSquare = result.isEnPassant()
        ? ((result.to[0] + result.from[1]) as Square)
        : result.to;
      capturedId = at.get(capturedSquare) ?? null;
      at.delete(capturedSquare);
    }
    at.delete(result.from);
    at.set(result.to, pieceId);

    let rook: CinemaPly["rook"] = null;
    if (result.isKingsideCastle() || result.isQueensideCastle()) {
      const rank = result.from[1];
      const from = ((result.isKingsideCastle() ? "h" : "a") + rank) as Square;
      const to = ((result.isKingsideCastle() ? "f" : "d") + rank) as Square;
      const rookId = at.get(from)!;
      at.delete(from);
      at.set(to, rookId);
      rook = { id: rookId, from, to };
    }

    const check = chess.inCheck();
    const defender = chess.turn();
    let checkedKingSquare: Square | null = null;
    let checkerSquares: Square[] = [];
    if (check) {
      checkedKingSquare = chess.findPiece({ type: "k", color: defender })[0] ?? null;
      if (checkedKingSquare) checkerSquares = chess.attackers(checkedKingSquare, defender === "w" ? "b" : "w");
    }

    plies.push({
      index: plies.length,
      origin,
      san: result.san,
      moveNumber,
      color: result.color,
      pieceId,
      from: result.from,
      to: result.to,
      capturedId,
      capturedSquare,
      rook,
      promotion: (result.promotion as PieceKind | undefined) ?? null,
      check,
      mate: chess.isCheckmate(),
      checkedKingSquare,
      checkerSquares,
      fenAfter: chess.fen(),
    });
  }

  const winner: Color = parsed.winner;
  const loser: Color = winner === "w" ? "b" : "w";
  const last = plies[plies.length - 1];
  const engineMate = extension.length > 0 && last.mate && last.color === winner;
  const realMate = parsed.finalStatus === "checkmate";
  const kind = realMate ? "checkmate" : engineMate ? "engine-checkmate" : "resignation";

  // Pada ending "resignation" dengan lanjutan yang gagal, buang lanjutan agar papan = posisi asli.
  const usedPlies = kind === "resignation" ? plies.slice(0, parsed.moves.length) : plies;
  const finalFen = usedPlies[usedPlies.length - 1].fenAfter;
  const finalBoard = new Chess(finalFen);
  const kingSquare = finalBoard.findPiece({ type: "k", color: loser })[0];
  const loserKingId = pieces.find((piece) => piece.kind === "k" && piece.color === loser)!.id;

  const loserName = loser === "w" ? parsed.info.white : parsed.info.black;
  const lastReal = usedPlies[parsed.moves.length - 1];
  const verb = stopVerb(parsed.stopReason);
  let note: string | null = null;
  if (kind === "engine-checkmate") {
    note = `Partai asli: ${loserName} ${verb} setelah ${plyLabel(lastReal)}. Lanjutan dari Stockfish.`;
  } else if (kind === "resignation" && options.engineFailed) {
    note = "Stockfish tidak menemukan skakmat dari posisi ini, jadi raja ditumbangkan.";
  }

  return {
    info: parsed.info,
    startFen: parsed.startFen,
    pieces,
    plies: usedPlies,
    realPlyCount: parsed.moves.length,
    ending: {
      kind,
      winner,
      loser,
      loserKingId,
      kingSquare,
      matingPieceId: kind === "resignation" ? null : last.pieceId,
      matingPly: kind === "resignation" ? null : last.index,
      stopReason: parsed.stopReason,
      note,
    },
  };
}
