// Membaca PGN (termasuk format ekspor Chess.com) menjadi ParsedGame.
// chess.js yang memutuskan skakmat, bukan header Result.

import { Chess, type Move } from "chess.js";
import type { Color, GameInfo, ParsedGame, ParsedPgn, PieceKind, StopReason } from "./types";

const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

type PgnError = Extract<ParsedPgn, { ok: false }>;

export interface ReviewGame {
  info: GameInfo;
  history: Move[];
  cinema: ParsedPgn;
}

function fail(issue: PgnError["issue"], message: string): PgnError {
  return { ok: false, issue, message };
}

/** Rapikan teks tempelan: BOM, CRLF, tanda kutip pintar, dan ambil partai pertama saja. */
function normalize(text: string): string {
  let pgn = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/[“”]/g, "\"").replace(/[‘’]/g, "'").trim();
  const events = [...pgn.matchAll(/^\[Event /gm)];
  if (events.length > 1 && events[1].index !== undefined) pgn = pgn.slice(0, events[1].index).trim();
  return pgn;
}

function clean(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed && trimmed !== "?" && trimmed !== "-" ? trimmed : null;
}

export function formatDate(raw: string | null): string | null {
  const match = raw ? /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(raw) : null;
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${day} ${MONTHS[month - 1]} ${match[1]}`;
}

export function formatTimeControl(raw: string | null): string | null {
  if (!raw) return null;
  const daily = /^1\/(\d+)$/.exec(raw);
  if (daily) {
    const days = Math.round(Number(daily[1]) / 86400);
    return days >= 1 ? `${days} hari per langkah` : null;
  }
  const match = /^(\d+)(?:\+(\d+))?$/.exec(raw);
  if (!match) return null;
  const seconds = Number(match[1]);
  const base = seconds % 60 === 0 ? String(seconds / 60) : (seconds / 60).toFixed(1).replace(/\.0$/, "");
  return `${base}+${match[2] ?? "0"}`;
}

function formatSite(raw: string | null): string | null {
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try { return new URL(raw).hostname.replace(/^www\./, ""); } catch { return raw; }
  }
  return raw;
}

export function detectStopReason(termination: string | null): StopReason {
  const text = (termination ?? "").toLowerCase();
  if (/menyerah|resign/.test(text)) return "resignation";
  if (/abandon|meninggalkan|ditinggal/.test(text)) return "abandon";
  if (/waktu|time/.test(text)) return "timeout";
  return "unknown";
}

function readInfo(headers: Record<string, string>): GameInfo {
  const result = headers.Result;
  return {
    white: clean(headers.White) ?? "Putih",
    black: clean(headers.Black) ?? "Hitam",
    whiteElo: clean(headers.WhiteElo),
    blackElo: clean(headers.BlackElo),
    event: clean(headers.Event),
    site: formatSite(clean(headers.Site)),
    date: formatDate(clean(headers.Date) ?? clean(headers.UTCDate)),
    timeControl: formatTimeControl(clean(headers.TimeControl)),
    result: result === "1-0" || result === "0-1" || result === "1/2-1/2" ? result : "*",
    termination: clean(headers.Termination),
  };
}

export function readPgn(text: string): ({ ok: true } & ReviewGame) | PgnError {
  const pgn = normalize(text);
  if (!pgn) return fail("empty", "Tempel PGN partai terlebih dahulu.");

  const variant = /\[Variant\s+"([^"]*)"\]/i.exec(pgn)?.[1];
  if (variant && !/^(standard|normal|from position)$/i.test(variant.trim())) {
    return fail("variant", `Varian "${variant}" belum didukung. Animasi hanya untuk catur standar.`);
  }

  const game = new Chess();
  try {
    game.loadPgn(pgn, { strict: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    const move = /Invalid move in PGN: (\S+)/i.exec(detail)?.[1];
    return fail("invalid", move
      ? `PGN tidak bisa dibaca: langkah "${move}" tidak legal di posisi itu.`
      : "PGN tidak bisa dibaca. Pastikan yang ditempel adalah teks PGN lengkap, termasuk daftar langkahnya.");
  }

  const history = game.history({ verbose: true });
  if (!history.length) return fail("no-moves", "PGN ini belum berisi langkah apa pun.");

  const info = readInfo(game.getHeaders());
  const mate = game.isCheckmate();
  if (mate) info.result = game.turn() === "w" ? "0-1" : "1-0";
  return { ok: true, info, history, cinema: cinemaEnding(game, history, info, mate) };
}

function cinemaEnding(game: Chess, history: Move[], info: GameInfo, mate: boolean): ParsedPgn {
  let winner: Color;
  if (mate) winner = game.turn() === "w" ? "b" : "w";
  else if (info.result === "1-0") winner = "w";
  else if (info.result === "0-1") winner = "b";
  else if (info.result === "1/2-1/2") return fail("draw", "Partai ini berakhir seri, jadi tidak ada raja yang jatuh untuk dianimasikan.");
  else return fail("unfinished", "PGN ini belum punya hasil (Result \"*\") dan tidak berakhir skakmat.");

  return {
    ok: true,
    game: {
      info,
      startFen: history[0].before,
      moves: history.map((move) => ({
        from: move.from,
        to: move.to,
        promotion: (move.promotion as PieceKind | undefined) ?? null,
      })),
      finalFen: game.fen(),
      finalStatus: mate ? "checkmate" : "no-mate",
      winner,
      stopReason: mate ? null : detectStopReason(info.termination),
    } satisfies ParsedGame,
  };
}

export function parsePgn(text: string): ParsedPgn {
  const parsed = readPgn(text);
  return parsed.ok ? parsed.cinema : parsed;
}
