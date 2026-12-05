import type { Move, PieceSymbol } from "chess.js";

const names: Record<PieceSymbol, string> = {
  p: "pion", n: "kuda", b: "gajah", r: "benteng", q: "menteri", k: "raja",
};

function describe(move: Move) {
  const side = move.color === "w" ? "putih" : "hitam";
  const short = move.isKingsideCastle();
  const castle = short || move.isQueensideCastle();
  let detail: string;
  if (castle) {
    const rank = move.from[1];
    detail = `Raja ${side} ke ${move.to}, benteng dari ${short ? "h" : "a"}${rank} ke ${short ? "f" : "d"}${rank}.`;
  } else {
    const name = names[move.piece];
    const subject = `${name[0].toUpperCase()}${name.slice(1)} ${side} dari ${move.from}`;
    if (move.isEnPassant()) {
      detail = `${subject} ke ${move.to}, menangkap pion di ${move.to[0]}${move.from[1]} secara en passant`;
    } else if (move.captured) {
      detail = `${subject} menangkap ${names[move.captured]} di ${move.to}`;
    } else {
      detail = `${subject} ke ${move.to}`;
    }
    detail += move.promotion ? ` dan promosi menjadi ${names[move.promotion]}.` : ".";
  }
  const check = move.san.endsWith("#") ? "Skakmat" : move.san.endsWith("+") ? "Skak" : null;
  const event = castle ? `Rokade ${short ? "pendek" : "panjang"}` : move.promotion ? "Promosi" :
    move.isEnPassant() ? "En passant" : move.captured ? "Tangkapan" : null;
  return { detail: check ? `${detail} ${check}.` : detail, moment: check ?? event };
}

export function buildScoresheet(history: Move[]) {
  const rows: { number: number; w: number | null; b: number | null }[] = [];
  const steps = history.map((move, index) => {
    // FEN awal impor bisa dimulai di tengah partai, termasuk saat giliran hitam.
    const number = Number(move.before.split(" ")[5]);
    const ply = index + 1;
    if (rows.at(-1)?.number !== number) rows.push({ number, w: null, b: null });
    rows[rows.length - 1][move.color] = ply;
    return { ply, move, notation: `${number}${move.color === "w" ? "." : "..."} ${move.san}`, ...describe(move) };
  });
  return { steps, rows, moments: steps.filter((step) => step.moment !== null) };
}
