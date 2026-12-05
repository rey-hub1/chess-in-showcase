// Kontrak bersama fitur sinema skakmat 3D.
//
// Alurnya satu arah:
//   PGN -> parse.ts (ParsedGame) -> finish.ts (opsional, MateLine)
//       -> game.ts (CinemaGame) -> director.ts (Director.evaluate(t) -> FrameState)
//       -> components/cinema/stage (WebGL), overlay (teks 2D), audio (cue)
//
// Director adalah fungsi murni dari waktu: `evaluate(t)` tidak menyimpan state,
// sehingga scrub, putar ulang, dan rekam video selalu menghasilkan gambar yang sama.
// Tidak ada kode three.js di lib/cinema.

import type { Square } from "chess.js";

export type Color = "w" | "b";
export type PieceKind = "p" | "n" | "b" | "r" | "q" | "k";
export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];

/* -------------------------------------------------------------------------- */
/* Parsing PGN                                                                */
/* -------------------------------------------------------------------------- */

export interface GameInfo {
  white: string;
  black: string;
  whiteElo: string | null;
  blackElo: string | null;
  event: string | null;
  site: string | null;
  /** Sudah diformat untuk ditampilkan, mis. "2 September 2026". */
  date: string | null;
  /** Sudah diformat, mis. "2+1". */
  timeControl: string | null;
  result: "1-0" | "0-1" | "1/2-1/2" | "*";
  /** Teks Termination apa adanya dari PGN. */
  termination: string | null;
}

/** Alasan partai berhenti tanpa skakmat di papan. */
export type StopReason = "resignation" | "timeout" | "abandon" | "unknown";

export interface ParsedMove {
  from: Square;
  to: Square;
  promotion: PieceKind | null;
}

export interface ParsedGame {
  info: GameInfo;
  startFen: string;
  moves: ParsedMove[];
  finalFen: string;
  /** "checkmate" hanya bila posisi akhir benar-benar skakmat menurut chess.js. */
  finalStatus: "checkmate" | "no-mate";
  winner: Color;
  stopReason: StopReason | null;
}

export type PgnIssue = "empty" | "invalid" | "no-moves" | "variant" | "draw" | "unfinished";

export type ParsedPgn =
  | { ok: true; game: ParsedGame }
  | { ok: false; issue: PgnIssue; message: string };

/** Lanjutan Stockfish dari posisi akhir partai sampai pemenang menskakmat. */
export interface MateLine {
  moves: ParsedMove[];
}

/* -------------------------------------------------------------------------- */
/* Partai yang siap difilmkan                                                 */
/* -------------------------------------------------------------------------- */

/** Satu bidak fisik sepanjang partai. id stabil; jenisnya bisa berubah saat promosi. */
export interface CinemaPiece {
  id: number;
  color: Color;
  kind: PieceKind;
  square: Square;
}

export interface CinemaPly {
  index: number;
  /** "game" = langkah asli PGN; "engine" = lanjutan Stockfish. */
  origin: "game" | "engine";
  san: string;
  moveNumber: number;
  color: Color;
  pieceId: number;
  from: Square;
  to: Square;
  capturedId: number | null;
  /** Berbeda dari `to` pada en passant. */
  capturedSquare: Square | null;
  /** Terisi saat rokade. */
  rook: { id: number; from: Square; to: Square } | null;
  promotion: PieceKind | null;
  check: boolean;
  mate: boolean;
  /** Kotak raja yang sedang diskak setelah langkah ini. */
  checkedKingSquare: Square | null;
  /** Kotak semua bidak yang menyerang raja setelah langkah ini. */
  checkerSquares: Square[];
  fenAfter: string;
}

/**
 * - "checkmate": skakmat asli di PGN.
 * - "engine-checkmate": PGN berhenti tanpa mat, Stockfish melanjutkan sampai mat.
 * - "resignation": PGN berhenti tanpa mat dan tanpa lanjutan; raja ditumbangkan.
 */
export type EndingKind = "checkmate" | "engine-checkmate" | "resignation";

export interface CinemaEnding {
  kind: EndingKind;
  winner: Color;
  loser: Color;
  loserKingId: number;
  /** Kotak raja yang kalah pada posisi akhir. */
  kingSquare: Square;
  /** Bidak yang melangkah pada langkah mat; null untuk "resignation". */
  matingPieceId: number | null;
  /** Indeks ply mat; null untuk "resignation". */
  matingPly: number | null;
  stopReason: StopReason | null;
  /**
   * Catatan jujur untuk kartu akhir, mis. "Partai asli: rey7171 menyerah setelah 20. Bb2.
   * Lanjutan dari Stockfish." Null untuk skakmat asli.
   */
  note: string | null;
}

export interface CinemaGame {
  info: GameInfo;
  startFen: string;
  pieces: CinemaPiece[];
  plies: CinemaPly[];
  /** Jumlah ply asli dari PGN; ply dengan indeks >= nilai ini adalah lanjutan engine. */
  realPlyCount: number;
  ending: CinemaEnding;
}

/* -------------------------------------------------------------------------- */
/* Director                                                                   */
/* -------------------------------------------------------------------------- */

export type SegmentName =
  | "intro"
  | "hyperlapse"
  | "stop-beat"
  | "continuation"
  | "buildup"
  | "anticipation"
  | "strike"
  | "kingfall"
  | "aftermath"
  | "hold";

export interface Segment {
  name: SegmentName;
  start: number;
  end: number;
}

export type AudioCueKind =
  | "drop"
  | "clack"
  | "capture"
  | "castle"
  | "check"
  | "riser"
  | "heartbeat"
  | "silence"
  | "whoosh"
  | "impact"
  | "crack"
  | "shatter"
  | "topple"
  | "title"
  | "resign";

export interface AudioCue {
  t: number;
  kind: AudioCueKind;
  /** 0..1 */
  gain: number;
  /** -1 (kiri) .. 1 (kanan) */
  pan: number;
  /** 1 = nada dasar */
  pitch: number;
}

export interface DirectorOptions {
  reducedMotion: boolean;
}

export interface Director {
  duration: number;
  segments: Segment[];
  /** Terurut menurut waktu. */
  cues: AudioCue[];
  /** Waktu mulai dan selesai tiap ply. Saat `end`, papan sama dengan posisi setelah ply itu. */
  plyTimes: { ply: number; start: number; end: number }[];
  /** Waktu benturan langkah mat; null untuk ending "resignation". */
  impactTime: number | null;
  /** Fungsi murni. t dijepit ke [0, duration]. */
  evaluate(t: number): FrameState;
}

/* -------------------------------------------------------------------------- */
/* FrameState: semua yang dibutuhkan renderer untuk menggambar satu frame     */
/* -------------------------------------------------------------------------- */

export interface PiecePose {
  id: number;
  color: Color;
  /** Jenis saat ini (berubah setelah promosi). */
  kind: PieceKind;
  visible: boolean;
  /** Titik pangkal model (tengah alas). Permukaan papan y = 0. */
  position: Vec3;
  /** Sudah termasuk arah hadap warna: hitam diputar 180 derajat pada sumbu Y. */
  rotation: Quat;
  /** Squash & stretch. Sumbu Y adalah tinggi bidak. */
  scale: Vec3;
  /** 0..1 pinggiran emas (pemenang). */
  glow: number;
  /** 0..1 retak membara merah (raja yang kalah). */
  heat: number;
  /** 0..1 menggelapkan bidak (latar saat fokus ke adegan utama). */
  dim: number;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical FOV dalam derajat, untuk viewport lanskap. Stage mengompensasi potret. */
  fov: number;
  /** Roll dalam radian. */
  roll: number;
  /** Jarak fokus world unit dari kamera ke bidang tajam. */
  focus: number;
  /** 0 = semua tajam, 1 = depth of field paling kuat. */
  aperture: number;
}

export type FxColor = "gold" | "red" | "white" | "green";

export interface BoardWave {
  x: number;
  z: number;
  /** Detik sejak gelombang mulai. */
  age: number;
  /** Tinggi puncak dalam world unit. */
  amplitude: number;
  /** Laju muka gelombang, world unit per detik. */
  speed: number;
  /** Lebar muka gelombang, world unit. */
  width: number;
  /** Peluruhan per detik. */
  decay: number;
}

export interface Shockwave {
  x: number;
  z: number;
  radius: number;
  thickness: number;
  alpha: number;
  color: FxColor;
}

export interface Burst {
  /** Stabil selama burst hidup, dipakai untuk memilih slot partikel. */
  id: string;
  kind: "dust" | "sparks" | "embers";
  origin: Vec3;
  /** Detik sejak burst mulai (sudah memperhitungkan slow motion). */
  age: number;
  life: number;
  /** 0..1 */
  strength: number;
  seed: number;
}

export interface Ghost {
  kind: PieceKind;
  color: Color;
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
  /** 0..1 */
  alpha: number;
}

export interface Beam {
  from: Vec3;
  to: Vec3;
  /** 0..1 */
  alpha: number;
  width: number;
  color: FxColor;
}

export interface SquareGlow {
  square: Square;
  color: FxColor;
  /** 0..1 */
  intensity: number;
}

export interface CrackFx {
  x: number;
  z: number;
  /** 0..1 panjang retakan pada papan. */
  progress: number;
  /** 0..1 kecerahan bara. */
  intensity: number;
  seed: number;
}

export interface ShatterFx {
  /** Detik sejak pecah (sudah memperhitungkan slow motion). */
  age: number;
  kind: PieceKind;
  color: Color;
  /** Pose bidak tepat saat pecah. */
  position: Vec3;
  rotation: Quat;
  /** Arah dorongan utama pecahan. */
  impulse: Vec3;
  seed: number;
}

export interface Title3D {
  text: string;
  /** Progres jatuh tiap huruf, 0 (belum masuk) .. 1 (menapak). */
  letters: number[];
  /** 0..1 kilau yang menyapu huruf. */
  shine: number;
}

export interface LightFx {
  position: Vec3;
  /** 0..1, stage memetakan ke intensitas fisik. */
  intensity: number;
}

export interface FxState {
  /** 1 = netral. */
  exposure: number;
  /** Kekuatan bloom. Normal sekitar 0.25, puncak benturan sekitar 1.6. */
  bloom: number;
  /** 0..1 chromatic aberration. */
  chroma: number;
  /** 0..1 */
  vignette: number;
  /** 0..1 */
  desaturate: number;
  /** 0..1 */
  grain: number;
  /** 0..1 kilat layar penuh putih keemasan. */
  flash: number;
  /** 0..1 pudar ke hitam. */
  fade: number;
  /** Pengali, 1 = normal. */
  keyLight: number;
  rimLight: number;
  ambient: number;
  kingLight: LightFx | null;
  winnerLight: LightFx | null;
  boardWaves: BoardWave[];
  shockwaves: Shockwave[];
  bursts: Burst[];
  ghosts: Ghost[];
  beams: Beam[];
  squareGlows: SquareGlow[];
  cracks: CrackFx | null;
  shatter: ShatterFx | null;
  title3d: Title3D | null;
}

export interface OverlayIntroCard {
  alpha: number;
  white: string;
  black: string;
  whiteElo: string | null;
  blackElo: string | null;
  /** Mis. "Chess.com · 2 September 2026 · 2+1". */
  meta: string | null;
}

export interface OverlayCaption {
  alpha: number;
  title: string;
  detail: string | null;
}

export interface OverlayEndCard {
  alpha: number;
  /** Mis. "enrialfrez menang". */
  headline: string;
  /** Mis. "Skakmat pada langkah 30 · Qg7#". */
  detail: string;
  /** Catatan jujur untuk lanjutan engine; null untuk skakmat asli. */
  note: string | null;
}

export interface OverlayState {
  /** 0..1 tinggi bilah sinema. */
  letterbox: number;
  intro: OverlayIntroCard | null;
  /** Notasi langkah berjalan, mis. "12. d3". */
  ticker: { alpha: number; text: string } | null;
  caption: OverlayCaption | null;
  /** Mis. "LANJUTAN STOCKFISH". */
  badge: { alpha: number; text: string } | null;
  end: OverlayEndCard | null;
}

export interface FrameState {
  t: number;
  segment: SegmentName;
  pieces: PiecePose[];
  camera: CameraPose;
  fx: FxState;
  overlay: OverlayState;
}

/* -------------------------------------------------------------------------- */
/* Sumber partai yang dibuka pemutar                                          */
/* -------------------------------------------------------------------------- */

/** "mate": lanjutkan sampai skakmat bila PGN berhenti tanpa mat. "original": tumbangkan raja. */
export type EndingPreference = "mate" | "original";

export interface CinemaRequest {
  game: ParsedGame;
  preference: EndingPreference;
}
