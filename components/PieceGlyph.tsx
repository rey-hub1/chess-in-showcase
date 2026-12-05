import { memo } from "react";

const carvings: Record<string, { body: string; cuts: string; light: string; foot: number }> = {
  p: {
    body: "M21 51c5-4 7-10 7-17-3-1-5-2-5-4s2-3 5-3c-4-2-6-5-6-9a10 10 0 0 1 20 0c0 4-2 7-6 9 3 0 5 1 5 3s-2 3-5 4c0 7 2 13 7 17Z",
    cuts: "M26 31q6 2 12 0", light: "M26 18q0-4 4-6", foot: 15,
  },
  r: {
    body: "M18 51c4-7 5-15 5-23l-6-5-2-13h8l1 6h5v-6h7v6h5l1-6h8l-2 13-6 5c0 8 1 16 5 23Z",
    cuts: "M18 23h28M24 29h16", light: "M27 33q0 9-3 14", foot: 18,
  },
  n: {
    body: "M17 51c0-7 4-13 11-17 4-3 7-6 8-11l-8 3-7 6-6-1-4-5 5-10 9-7 4-5 3 5 6-6 2 8c12 4 17 14 15 28l-2 12Z",
    cuts: "m14 26 5 2 6-5m2-9 5-2m7 3q11 6 11 23",
    light: "M21 46q2-5 8-9", foot: 20,
  },
  b: {
    body: "M18 51c6-3 9-7 10-12l-6-3v-4c-3-2-5-5-5-8 0-6 7-13 13-17a3.5 3.5 0 1 1 4 0c6 4 13 11 13 17 0 3-2 6-5 8v4l-6 3c1 5 4 9 10 12Z",
    cuts: "m28 13 8 12M23 32q9 3 18 0m-15 6q6 2 12 0",
    light: "M22 24q0-4 3-7", foot: 18,
  },
  q: {
    body: "m20 51 6-13-4-3-9-19 12 7 7-14 7 14 12-7-9 19-4 3 6 13Z",
    cuts: "m16 19 9 11m23-11-9 11M23 33q9-3 18 0m-15 5q6-2 12 0",
    light: "m31 18-4 8", foot: 20,
  },
  k: {
    body: "M19 51c4-4 7-9 7-14l-6-3-5-12c-3-8 7-13 15-6v-4h-5V7h5V2h5v5h5v5h-5v4c8-7 17-2 14 6l-5 12-6 3c0 5 3 10 7 14Z",
    cuts: "M32 20v9m-12 3q12-4 24 0m-18 5q6-2 12 0",
    light: "M19 21q-1-3 2-4", foot: 20,
  },
};

export const PieceGlyph = memo(function PieceGlyph({ piece, size = "90%" }: { piece: string; size?: string }) {
  const white = piece[0] === "w";
  const kind = piece[1];
  const carving = carvings[kind];
  if (!carving) return null;
  const { body, cuts, light, foot } = carving;
  const edge = white ? "#304236" : "#1b3025";
  const detail = white ? "#756f55" : "#a4b69d";
  return (
    <svg className="piece-glyph" viewBox="0 0 64 64" width={size} height={size}
      fill={white ? "#fcf8e8" : "#293f32"} stroke={edge} strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={body} />
      {kind === "q" && <g><circle cx="13" cy="14" r="3" /><circle cx="32" cy="7" r="3.5" /><circle cx="51" cy="14" r="3" /></g>}
      <path d={cuts} fill="none" stroke={detail} strokeWidth="1.45" />
      <path d={light} fill="none" stroke={white ? "#fff" : "#80947f"} strokeWidth="2" />
      {kind === "n" && <circle cx="27" cy="17" r="1.6" fill={white ? edge : "#d7d9b8"} stroke="none" />}
      <path d={`M${34 - foot} 50q${foot - 2} -3 ${2 * foot - 4} 0l4 5v3q-${foot + 2} 3 -${2 * foot + 4} 0v-3Z`} />
      <path d={`M${32 - foot} 55q${foot} 2 ${2 * foot} 0`} fill="none" stroke={detail} strokeWidth="1.5" />
    </svg>
  );
});
