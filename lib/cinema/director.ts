// Sutradara film: menyusun linimasa dari CinemaGame lalu menghitung FrameState
// untuk sembarang waktu t. evaluate(t) murni: tidak ada state antar panggilan,
// acak hanya dari PRNG berbenih isi partai.

import type { Square } from "chess.js";
import { plyLabel, stopVerb } from "./game";
import { BOARD_HALF, PIECE_METRICS, TABLE_Y, boardWaveHeight, squareToWorld } from "./space";
import type {
  AudioCue, AudioCueKind, BoardWave, Burst, CameraPose, CinemaGame, CinemaPly, Color, Director,
  DirectorOptions, FrameState, FxState, Ghost, OverlayState, PieceKind, PiecePose, Quat, Segment,
  SegmentName, Vec3,
} from "./types";

/* -------------------------------------------------------------------------- */
/* Matematika kecil                                                           */
/* -------------------------------------------------------------------------- */

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, s: number) => a + (b - a) * s;
const smooth = (s: number) => { const x = clamp(s); return x * x * (3 - 2 * x); };
const easeInOut = (s: number) => { const x = clamp(s); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOut = (s: number) => 1 - Math.pow(1 - clamp(s), 3);
const easeIn = (s: number) => Math.pow(clamp(s), 2);
const ramp = (t: number, a: number, b: number) => clamp((t - a) / Math.max(b - a, 1e-6));
/** Naik di [a,b], turun di [c,d]. */
const window4 = (t: number, a: number, b: number, c: number, d: number) => Math.min(ramp(t, a, b), 1 - ramp(t, c, d));

function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function qAxis(x: number, y: number, z: number, angle: number): Quat {
  const len = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2) / len;
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}
const qYaw = (angle: number) => qAxis(0, 1, 0, angle);

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/* -------------------------------------------------------------------------- */
/* Event per bidak                                                            */
/* -------------------------------------------------------------------------- */

type Style = "hyper" | "hero" | "strike";

interface Rest {
  kind: PieceKind;
  /** Pose akhir event; dipakai sampai event berikutnya mulai. */
  pos: Vec3;
  rot: Quat;
  onBoard: boolean;
  visible: boolean;
}

interface PieceEvent {
  t0: number;
  t1: number;
  type: "drop" | "move" | "captured" | "topple" | "shatter";
  end: Rest;
  // move
  from?: { x: number; z: number };
  to?: { x: number; z: number };
  style?: Style;
  knight?: boolean;
  // captured
  slot?: Vec3;
  tumbleAxis?: Vec3;
  apex?: number;
  // topple
  dir?: { x: number; z: number };
  fallDuration?: number;
  tremble?: number;
}

interface Track {
  id: number;
  color: Color;
  yaw: number;
  initial: Rest;
  events: PieceEvent[];
}

/* -------------------------------------------------------------------------- */
/* Director                                                                   */
/* -------------------------------------------------------------------------- */

const SLOT_X = 5.15;
const SLOT_COL = 1.85;
const SLOT_ROW = 0.86;

export function createDirector(game: CinemaGame, options: DirectorOptions): Director {
  const calm = options.reducedMotion;
  const rand = mulberry(hash(game.plies.map((p) => p.san).join(" ") + game.startFen));
  const { ending } = game;
  const plies = game.plies;
  const P = plies.length;
  const isMate = ending.kind !== "resignation";
  const winnerName = ending.winner === "w" ? game.info.white : game.info.black;
  const loserName = ending.loser === "w" ? game.info.white : game.info.black;

  /* ---------------- linimasa ---------------- */

  const segments: Segment[] = [];
  let clock = 0;
  const push = (name: SegmentName, duration: number) => {
    if (duration <= 0) return;
    segments.push({ name, start: clock, end: clock + duration });
    clock += duration;
  };
  const seg = (name: SegmentName) => segments.find((s) => s.name === name) ?? null;

  const plyTimes: Director["plyTimes"] = [];
  const plyStyle: Style[] = [];
  const setPly = (index: number, start: number, end: number, style: Style) => {
    plyTimes[index] = { ply: index, start, end };
    plyStyle[index] = style;
  };

  const mating = isMate ? P - 1 : -1;
  const real = game.realPlyCount;
  const beforeEnd = isMate ? P - 1 : P; // ply sebelum langkah mat / akhir
  let buildFrom: number;
  let hyperEnd: number;
  let contFrom = -1;
  if (ending.kind === "engine-checkmate") {
    const engineBefore = beforeEnd - real;
    const build = Math.min(4, Math.max(0, engineBefore));
    buildFrom = beforeEnd - build;
    hyperEnd = real;
    contFrom = real;
  } else {
    buildFrom = Math.max(0, beforeEnd - 4);
    hyperEnd = buildFrom;
  }

  push("intro", 3.4);
  const hyperCount = hyperEnd;
  if (hyperCount > 0) {
    const d = clamp(11 / hyperCount, 0.05, 0.38);
    push("hyperlapse", hyperCount * d);
    for (let i = 0; i < hyperCount; i++) setPly(i, clock - (hyperCount - i) * d, clock - (hyperCount - i - 1) * d, "hyper");
  }
  if (ending.kind === "engine-checkmate") {
    push("stop-beat", 3.2);
    const n = buildFrom - contFrom;
    if (n > 0) {
      const d = clamp(9 / n, 0.14, 0.5);
      push("continuation", n * d);
      for (let i = 0; i < n; i++) setPly(contFrom + i, clock - (n - i) * d, clock - (n - i - 1) * d, "hyper");
    }
  }
  const buildCount = beforeEnd - buildFrom;
  if (buildCount > 0) {
    const d = 1.3;
    push("buildup", buildCount * d);
    for (let i = 0; i < buildCount; i++) {
      const s = clock - (buildCount - i) * d;
      setPly(buildFrom + i, s + 0.15, s + 1.05, "hero");
    }
  }
  if (isMate) {
    push("anticipation", 2.3);
    push("strike", 1.15);
    setPly(mating, clock - 1.15, clock, "strike");
    push("kingfall", 4.6);
    push("aftermath", 5.6);
  } else {
    push("stop-beat", 4.4);
    push("aftermath", 4.2);
  }
  push("hold", 2.6);
  const duration = clock;
  const impactTime = isMate ? seg("strike")!.end : null;

  /* ---------------- posisi tiap batas ply ---------------- */

  const pieceById = new Map(game.pieces.map((p) => [p.id, p]));
  type Spot = { id: number; kind: PieceKind; color: Color; square: Square };
  const boards: Spot[][] = [];
  {
    const map = new Map<number, Spot>();
    game.pieces.forEach((p) => map.set(p.id, { id: p.id, kind: p.kind, color: p.color, square: p.square }));
    boards.push([...map.values()].map((s) => ({ ...s })));
    for (const ply of plies) {
      if (ply.capturedId !== null) map.delete(ply.capturedId);
      const mover = map.get(ply.pieceId)!;
      mover.square = ply.to;
      if (ply.promotion) mover.kind = ply.promotion;
      if (ply.rook) map.get(ply.rook.id)!.square = ply.rook.to;
      boards.push([...map.values()].map((s) => ({ ...s })));
    }
  }
  const finalBoard = boards[P];

  /* ---------------- track bidak ---------------- */

  const lyingRot = (side: number, yaw: number): Quat => qMul(qAxis(0, 0, 1, side < 0 ? Math.PI / 2 : -Math.PI / 2), qYaw(yaw));
  const tracks = new Map<number, Track>();
  for (const piece of game.pieces) {
    const { x, z } = squareToWorld(piece.square);
    const yaw = piece.color === "b" ? Math.PI : 0;
    const rest: Rest = { kind: piece.kind, pos: [x, 0, z], rot: qYaw(yaw), onBoard: true, visible: true };
    const track: Track = { id: piece.id, color: piece.color, yaw, initial: { ...rest, visible: false }, events: [] };
    // Intro: jatuh dari atas sebagai gelombang diagonal.
    const file = piece.square.charCodeAt(0) - 97;
    const rank = Number(piece.square[1]) - 1;
    const t0 = 0.55 + (file + (7 - rank) * 0.6) * 0.085 + rand() * 0.05;
    track.events.push({ t0, t1: t0 + 0.42, type: "drop", end: rest });
    tracks.set(piece.id, track);
  }
  const current = (id: number): Rest => {
    const track = tracks.get(id)!;
    return track.events.length ? track.events[track.events.length - 1].end : track.initial;
  };

  const slotCount: Record<Color, number> = { w: 0, b: 0 };
  const captureContact: number[] = [];

  plies.forEach((ply, index) => {
    const timing = plyTimes[index];
    const style = plyStyle[index];
    const addMove = (id: number, fromSq: Square, toSq: Square, t0: number, t1: number, promo: PieceKind | null) => {
      const before = current(id);
      const to = squareToWorld(toSq);
      tracks.get(id)!.events.push({
        t0, t1, type: "move", style,
        from: squareToWorld(fromSq), to,
        knight: before.kind === "n",
        end: { ...before, kind: promo ?? before.kind, pos: [to.x, 0, to.z] },
      });
    };
    addMove(ply.pieceId, ply.from, ply.to, timing.start, timing.end, ply.promotion);
    if (ply.rook) addMove(ply.rook.id, ply.rook.from, ply.rook.to, lerp(timing.start, timing.end, 0.15), timing.end, null);

    if (ply.capturedId !== null && ply.capturedSquare) {
      const victim = pieceById.get(ply.capturedId)!;
      const before = current(ply.capturedId);
      const side = victim.color === "w" ? -1 : 1;
      const n = slotCount[victim.color]++;
      const column = Math.floor(n / 9);
      const row = n % 9;
      const metric = PIECE_METRICS[before.kind];
      const slot: Vec3 = [side * (SLOT_X + column * SLOT_COL), TABLE_Y + metric.baseRadius, 3.45 - row * SLOT_ROW];
      const contact = style === "strike" ? timing.end : lerp(timing.start, timing.end, 0.78);
      const flight = style === "hyper" ? 0.5 : style === "strike" ? 1.25 : 0.8;
      captureContact[index] = contact;
      const yaw = (rand() - 0.5) * 0.5;
      tracks.get(ply.capturedId)!.events.push({
        t0: contact, t1: contact + flight, type: "captured",
        from: squareToWorld(ply.capturedSquare), slot,
        tumbleAxis: [rand() - 0.5, 0, rand() - 0.5],
        apex: style === "strike" ? 2.6 : style === "hero" ? 1.5 : 0.9,
        end: { kind: before.kind, pos: slot, rot: lyingRot(side, yaw), onBoard: false, visible: true },
      });
    }
  });

  // Ending: raja tumbang (dan pecah bila mat), bidak yang kalah ikut tumbang.
  const kingFinal = squareToWorld(ending.kingSquare);
  const matingTo = isMate ? squareToWorld(plies[mating].to) : null;
  let kingDir = { x: 0, z: ending.loser === "w" ? 1 : -1 };
  if (matingTo) {
    const dx = kingFinal.x - matingTo.x;
    const dz = kingFinal.z - matingTo.z;
    const len = Math.hypot(dx, dz);
    if (len > 0.01) kingDir = { x: dx / len, z: dz / len };
  }
  const kingFall = isMate
    ? { t0: seg("kingfall")!.start + 1.15, dur: 1.45, tremble: 1.1 }
    : { t0: seg("stop-beat")!.start + 1.6, dur: 1.9, tremble: 0 };
  const kingContact = kingFall.t0 + kingFall.dur;
  {
    const before = current(ending.loserKingId);
    const end = toppledRest(before, kingDir, "k");
    tracks.get(ending.loserKingId)!.events.push({
      t0: kingFall.t0, t1: kingContact, type: "topple", dir: kingDir, fallDuration: kingFall.dur,
      tremble: kingFall.tremble, end,
    });
    if (isMate && !calm) {
      tracks.get(ending.loserKingId)!.events.push({ t0: kingContact, t1: kingContact, type: "shatter", end: { ...end, visible: false } });
    }
  }
  const toppleTimes: number[] = [];
  const toppleSpots: { t: number; x: number; z: number }[] = [];
  if (isMate) {
    const start = seg("aftermath")!.start + 0.5;
    for (const spot of finalBoard) {
      if (spot.color !== ending.loser || spot.id === ending.loserKingId) continue;
      const p = squareToWorld(spot.square);
      const dx = p.x - kingFinal.x;
      const dz = p.z - kingFinal.z;
      const dist = Math.hypot(dx, dz);
      const angle = Math.atan2(dz, dx) + (rand() - 0.5) * 0.9;
      const dir = dist < 0.01 ? { x: 1, z: 0 } : { x: Math.cos(angle), z: Math.sin(angle) };
      const t0 = start + dist * 0.13 + rand() * 0.08;
      const fall = 0.55 + rand() * 0.15;
      const before = current(spot.id);
      tracks.get(spot.id)!.events.push({ t0, t1: t0 + fall, type: "topple", dir, fallDuration: fall, tremble: 0, end: toppledRest(before, dir, before.kind) });
      toppleTimes.push(t0 + fall);
      toppleSpots.push({ t: t0 + fall, x: p.x + dir.x * 0.6, z: p.z + dir.z * 0.6 });
    }
  }

  function toppleAngle(kind: PieceKind) {
    const m = PIECE_METRICS[kind];
    return Math.PI / 2 + Math.atan((m.baseRadius - m.headRadius) / m.height);
  }
  function toppledPose(base: Vec3, dir: { x: number; z: number }, kind: PieceKind, theta: number, yaw: number) {
    const r = PIECE_METRICS[kind].baseRadius;
    const pos: Vec3 = [
      base[0] + dir.x * r * (1 - Math.cos(theta)),
      base[1] + r * Math.sin(theta),
      base[2] + dir.z * r * (1 - Math.cos(theta)),
    ];
    const rot = qMul(qAxis(dir.z, 0, -dir.x, theta), qYaw(yaw));
    return { pos, rot };
  }
  function toppledRest(before: Rest, dir: { x: number; z: number }, kind: PieceKind): Rest {
    const yaw = Math.atan2(2 * (before.rot[3] * before.rot[1]), 1 - 2 * before.rot[1] * before.rot[1]);
    const { pos, rot } = toppledPose([before.pos[0], 0, before.pos[2]], dir, kind, toppleAngle(kind), yaw);
    return { ...before, pos, rot };
  }

  const trackList = [...tracks.values()];
  trackList.forEach((track) => track.events.sort((a, b) => a.t0 - b.t0));

  /* ---------------- gelombang papan ---------------- */

  interface WaveEvent { t: number; x: number; z: number; amplitude: number; speed: number; width: number; decay: number; life: number }
  const waveEvents: WaveEvent[] = [];
  plies.forEach((ply, index) => {
    if (plyStyle[index] !== "hero") return;
    const p = squareToWorld(ply.to);
    waveEvents.push({ t: plyTimes[index].end, x: p.x, z: p.z, amplitude: calm ? 0.01 : 0.035, speed: 5, width: 0.5, decay: 3.5, life: 1.2 });
  });
  if (impactTime !== null && matingTo) {
    waveEvents.push({ t: impactTime, x: matingTo.x, z: matingTo.z, amplitude: calm ? 0.04 : 0.2, speed: 6.5, width: 0.75, decay: 1.5, life: 3 });
  }
  if (isMate && !calm) waveEvents.push({ t: kingContact, x: kingFinal.x, z: kingFinal.z, amplitude: 0.07, speed: 5, width: 0.55, decay: 2.2, life: 2 });

  function wavesAt(t: number): BoardWave[] {
    const out: BoardWave[] = [];
    for (const w of waveEvents) {
      const age = t - w.t;
      if (age < 0 || age > w.life) continue;
      out.push({ x: w.x, z: w.z, age, amplitude: w.amplitude, speed: w.speed, width: w.width, decay: w.decay });
    }
    return out;
  }

  /* ---------------- pose bidak ---------------- */

  function poseOf(track: Track, t: number, waves: readonly BoardWave[]): { rest: Rest; pos: Vec3; rot: Quat; scale: Vec3; airborne: boolean } {
    const events = track.events;
    let lo = 0;
    let hi = events.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid].t0 <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const unit: Vec3 = [1, 1, 1];
    if (found < 0) return { rest: track.initial, pos: track.initial.pos, rot: track.initial.rot, scale: unit, airborne: false };
    const ev = events[found];
    const prev = found > 0 ? events[found - 1].end : track.initial;
    const yawQ = qYaw(track.yaw);

    if (t < ev.t1) {
      const s = (t - ev.t0) / (ev.t1 - ev.t0);
      if (ev.type === "drop") {
        const fall = easeIn(s);
        const y = lerp(3.2, 0, fall);
        const squash = s > 0.9 ? 1 - (s - 0.9) * 0.6 : 1 + fall * 0.04;
        return { rest: ev.end, pos: [ev.end.pos[0], y, ev.end.pos[2]], rot: ev.end.rot, scale: [1, squash, 1], airborne: true };
      }
      if (ev.type === "move") return moving(ev, prev, s, yawQ);
      if (ev.type === "captured") return captured(ev, prev, s);
      if (ev.type === "topple") {
        const age = t - ev.t0;
        const yaw = track.yaw;
        const theta = toppleTheta(age, ev.fallDuration!, ev.tremble!, toppleAngle(ev.end.kind));
        const base: Vec3 = [prev.pos[0], 0, prev.pos[2]];
        const tremble = ev.tremble! > 0 && age < ev.tremble! ? Math.sin(age * 70) * 0.02 * ramp(age, 0, ev.tremble!) : 0;
        const { pos, rot } = toppledPose(base, ev.dir!, ev.end.kind, theta, yaw);
        return { rest: ev.end, pos: [pos[0] + tremble, pos[1], pos[2]], rot, scale: unit, airborne: false };
      }
    }

    // Diam: pose akhir event, plus goyangan pendaratan dan sisa pantulan.
    const rest = ev.end;
    const since = t - ev.t1;
    let rot = rest.rot;
    let pos = rest.pos;
    let scale = unit;
    if (ev.type === "move" && since < 0.5) {
      const dx = ev.to!.x - ev.from!.x;
      const dz = ev.to!.z - ev.from!.z;
      const len = Math.hypot(dx, dz) || 1;
      const wobble = (ev.style === "hyper" ? 0.025 : 0.06) * Math.exp(-since * 9) * Math.sin(since * 26);
      rot = qMul(qAxis(dz / len, 0, -dx / len, wobble), rest.rot);
      scale = [1, 1 - 0.07 * Math.exp(-since * 18) * (ev.style === "hyper" ? 0.4 : 1), 1];
    } else if (ev.type === "drop" && since < 0.35) {
      scale = [1, 1 - 0.06 * Math.exp(-since * 16), 1];
    } else if (ev.type === "topple" && since < 0.6) {
      const bounce = 0.13 * Math.exp(-since * 7) * Math.abs(Math.sin(since * 13));
      const theta = toppleAngle(rest.kind) - bounce;
      const yaw = track.yaw;
      const base: Vec3 = [prev.pos[0], 0, prev.pos[2]];
      ({ pos, rot } = toppledPose(base, ev.dir!, rest.kind, theta, yaw));
    } else if (ev.type === "captured" && since < 0.4) {
      pos = [pos[0], pos[1] + 0.18 * Math.exp(-since * 9) * Math.abs(Math.sin(since * 16)), pos[2]];
    }
    if (rest.onBoard && waves.length) pos = [pos[0], pos[1] + boardWaveHeight(waves, pos[0], pos[2]), pos[2]];
    return { rest, pos, rot, scale, airborne: false };
  }

  function toppleTheta(age: number, fall: number, tremble: number, final: number) {
    if (age < tremble) return 0.05 * ramp(age, 0, tremble);
    const s = clamp((age - tremble) / (fall - tremble));
    return lerp(tremble > 0 ? 0.05 : 0, final, Math.pow(s, 2.2));
  }

  function moving(ev: PieceEvent, prev: Rest, s: number, yawQ: Quat) {
    const from = ev.from!;
    const to = ev.to!;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz) || 1;
    let e: number;
    let y: number;
    let lean: number;
    if (ev.style === "strike") {
      const hang = 0.4;
      const height = 1.7 + dist * 0.12;
      if (s < hang) {
        e = 0.08 * easeOut(s / hang);
        y = height * easeOut(s / hang);
        lean = -0.25 * Math.sin((s / hang) * Math.PI);
      } else {
        const k = (s - hang) / (1 - hang);
        e = 0.08 + 0.92 * Math.pow(k, 2.4);
        y = height * (1 - Math.pow(k, 2.2));
        lean = 0.35 * Math.sin(k * Math.PI * 0.9);
      }
    } else {
      e = easeInOut(s);
      const height = ev.knight ? 0.7 + dist * 0.05 : ev.style === "hero" ? 0.32 + dist * 0.05 : 0.12 + dist * 0.03;
      y = height * Math.sin(Math.PI * clamp(s));
      lean = (ev.style === "hero" ? 0.22 : 0.12) * Math.sin(2 * Math.PI * s);
    }
    const pos: Vec3 = [lerp(from.x, to.x, e), y, lerp(from.z, to.z, e)];
    const rot = qMul(qAxis(dz / dist, 0, -dx / dist, lean), yawQ);
    const stretch = ev.style === "strike" ? 1 + 0.08 * Math.sin(Math.PI * s) : 1 + 0.04 * Math.sin(Math.PI * s);
    const kind = s > 0.98 ? ev.end.kind : prev.kind;
    return { rest: { ...prev, kind }, pos, rot, scale: [1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch)] as Vec3, airborne: true };
  }

  /** Bidak tertangkap berputar pada titik tengahnya, bukan pada alasnya, agar tidak menembus papan. */
  function captured(ev: PieceEvent, prev: Rest, s: number) {
    const from = ev.from!;
    const slot = ev.slot!;
    const half = PIECE_METRICS[prev.kind].height / 2;
    const endRot = ev.end.rot;
    const c0: Vec3 = [from.x, half, from.z];
    const up1 = rotate(endRot, [0, half, 0]);
    const c1: Vec3 = [slot[0] + up1[0], slot[1] + up1[1], slot[2] + up1[2]];
    const e = clamp(s);
    const h = easeOut(e);
    const center: Vec3 = [lerp(c0[0], c1[0], h), lerp(c0[1], c1[1], e) + ev.apex! * 4 * e * (1 - e), lerp(c0[2], c1[2], h)];
    const axis = ev.tumbleAxis!;
    const spinAmount = (1 - easeOut(e)) * Math.PI * 3 * smooth(e / 0.15);
    const spin = qAxis(axis[0] || 0.01, 0, axis[2], spinAmount);
    const rot = qMul(spin, slerpish(prev.rot, endRot, easeInOut(e)));
    const up = rotate(rot, [0, half, 0]);
    const pos: Vec3 = [center[0] - up[0], center[1] - up[1], center[2] - up[2]];
    return { rest: ev.end, pos, rot, scale: [1, 1, 1] as Vec3, airborne: true };
  }

  /* ---------------- kamera ---------------- */

  const winnerAz = ending.winner === "w" ? 0 : Math.PI;
  const standing = (k: number) => boards[clamp(k, 0, P)];

  function blocked(cam: Vec3, subject: Vec3, k: number, skip: Set<number>): number {
    let hits = 0;
    for (const spot of standing(k)) {
      if (skip.has(spot.id)) continue;
      const p = squareToWorld(spot.square);
      const m = PIECE_METRICS[spot.kind];
      for (let i = 1; i <= 14; i++) {
        const s = i / 15;
        const x = lerp(cam[0], subject[0], s);
        const y = lerp(cam[1], subject[1], s);
        const z = lerp(cam[2], subject[2], s);
        if (y < m.height + 0.05 && Math.hypot(x - p.x, z - p.z) < m.baseRadius + 0.12) { hits++; break; }
      }
    }
    return hits;
  }
  function orbit(target: Vec3, az: number, dist: number, height: number): Vec3 {
    return [target[0] + Math.sin(az) * dist, target[1] + height, target[2] + Math.cos(az) * dist];
  }
  /** Azimut terbaik di sekitar `prefer` yang tidak terhalang bidak. */
  function pickAz(target: Vec3, prefer: number, dist: number, height: number, k: number, skip: Set<number>): number {
    let best = prefer;
    let bestScore = Infinity;
    for (let i = 0; i < 24; i++) {
      const offset = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 12);
      const az = prefer + offset;
      const cam = orbit(target, az, dist, height);
      const score = blocked(cam, target, k, skip) * 10 + Math.abs(offset) * 0.6;
      if (score < bestScore) { bestScore = score; best = az; }
    }
    return best;
  }

  interface HeroShot { start: number; end: number; target: Vec3; az: number; dist: number; height: number; fov: number; drift: number }
  const heroShots: HeroShot[] = [];
  for (let i = buildFrom; i < beforeEnd; i++) {
    const ply = plies[i];
    const to = squareToWorld(ply.to);
    const target: Vec3 = [to.x, 0.45, to.z];
    const prefer = (ply.color === "w" ? 0 : Math.PI) + (rand() - 0.5) * 1.6;
    const az = pickAz(target, prefer, 4.3, 1.8, i + 1, new Set([ply.pieceId]));
    const time = plyTimes[i];
    heroShots.push({ start: time.start - 0.15, end: time.start + 1.15, target, az, dist: 4.3, height: 1.8, fov: 36, drift: (rand() - 0.5) * 0.35 });
  }

  const matePly = isMate ? plies[mating] : null;
  const matingFrom = matePly ? squareToWorld(matePly.from) : null;
  const matingKind: PieceKind = matePly ? (pieceKindAt(mating, matePly.pieceId)) : "k";
  function pieceKindAt(k: number, id: number): PieceKind {
    return boards[k].find((s) => s.id === id)?.kind ?? "p";
  }
  const kingTarget: Vec3 = [kingFinal.x, 0.75, kingFinal.z];

  let anticipationAz = winnerAz;
  let strikeAz = winnerAz;
  let kingAz = winnerAz;
  if (matePly && matingFrom && matingTo) {
    const subject: Vec3 = [matingFrom.x, PIECE_METRICS[matingKind].height * 0.55, matingFrom.z];
    // Kamera di belakang bidak, menatap ke arah raja.
    const away = Math.atan2(matingFrom.x - kingFinal.x, matingFrom.z - kingFinal.z);
    anticipationAz = pickAz(subject, away + 0.5, 2.6, 0.75, mating, new Set([matePly.pieceId, ending.loserKingId]));
    const mid: Vec3 = [(matingFrom.x + matingTo.x) / 2, 0.8, (matingFrom.z + matingTo.z) / 2];
    const dx = matingTo.x - matingFrom.x;
    const dz = matingTo.z - matingFrom.z;
    const side = Math.atan2(dx, dz) + Math.PI / 2;
    const sideAz = Math.cos(side - winnerAz) >= 0 ? side : side + Math.PI;
    strikeAz = pickAz(mid, sideAz, 5, 2.1, mating, new Set([matePly.pieceId]));
    // Raja jatuh menyamping terhadap kamera.
    const fallAz = Math.atan2(kingDir.x, kingDir.z) + Math.PI / 2;
    const preferKing = Math.cos(fallAz - winnerAz) >= 0 ? fallAz : fallAz + Math.PI;
    kingAz = pickAz(kingTarget, preferKing, 3.3, 1.0, P, new Set([ending.loserKingId]));
  } else {
    const fallAz = Math.atan2(kingDir.x, kingDir.z) + Math.PI / 2;
    const preferKing = Math.cos(fallAz - winnerAz) >= 0 ? fallAz : fallAz + Math.PI;
    kingAz = pickAz(kingTarget, preferKing, 3, 0.9, P, new Set([ending.loserKingId]));
  }

  function pose(position: Vec3, target: Vec3, fov: number, aperture = 0, roll = 0): CameraPose {
    const focus = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
    return { position, target, fov, roll, focus, aperture: calm ? aperture * 0.5 : aperture };
  }

  function cameraAt(t: number, segment: Segment): CameraPose {
    const local = t - segment.start;
    const len = segment.end - segment.start;
    const s = local / len;
    const center: Vec3 = [0, 0, 0];
    switch (segment.name) {
      case "intro": {
        const e = easeInOut(s);
        return pose(orbit(center, winnerAz + lerp(-0.5, -0.25, e), lerp(9, 10.5, e), lerp(14, 8.6, e)), center, 38);
      }
      case "hyperlapse":
      case "continuation": {
        const dir = segment.name === "hyperlapse" ? 1 : -1;
        const base = segment.name === "hyperlapse" ? winnerAz - 0.25 : winnerAz + 0.6;
        const az = base + dir * Math.min(len, 12) * 0.045 * s * 2;
        return pose(orbit(center, az, 10.3, segment.name === "hyperlapse" ? 8.4 : 7.4), [0, -0.2, 0], 38);
      }
      case "stop-beat": {
        const e = easeInOut(s);
        const dist = isMate ? lerp(7, 3.8, e) : lerp(6, 3.2, e);
        const height = isMate ? lerp(5, 2.2, e) : lerp(4.5, 1.4, e);
        return pose(orbit(kingTarget, kingAz + lerp(0.35, 0, e), dist, height), kingTarget, 36, isMate ? 0 : 0.35 * e);
      }
      case "buildup": {
        const shot = heroShots.find((h) => t >= h.start && t < h.end) ?? heroShots[heroShots.length - 1];
        const k = clamp((t - shot.start) / (shot.end - shot.start));
        const cam = orbit(shot.target, shot.az + shot.drift * k, lerp(shot.dist, shot.dist - 0.5, k), shot.height);
        return pose(cam, shot.target, shot.fov, 0.25);
      }
      case "anticipation": {
        const subject: Vec3 = [matingFrom!.x, PIECE_METRICS[matingKind].height * 0.55, matingFrom!.z];
        const e = easeInOut(s);
        const fov = calm ? 32 : lerp(36, 24, e);
        // Dolly zoom: jarak menyesuaikan agar ukuran subjek tetap.
        const dist = 2.6 * Math.tan((36 * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
        const cam = orbit(subject, anticipationAz + 0.25 * e, dist, 0.75 - 0.25 * e);
        return pose(cam, subject, fov, 0.6);
      }
      case "strike": {
        const from = matingFrom!;
        const to = matingTo!;
        const k = easeInOut(s);
        const target: Vec3 = [lerp(from.x, to.x, lerp(0.2, 0.85, k)), 0.75, lerp(from.z, to.z, lerp(0.2, 0.85, k))];
        const dist = Math.max(4.4, Math.hypot(to.x - from.x, to.z - from.z) * 1.05 + 2.6);
        return pose(orbit(target, strikeAz + (calm ? 0 : 0.28 * k), dist, 2.1 - 0.5 * k), target, 38, 0.15);
      }
      case "kingfall": {
        const e = easeOut(s);
        const cam = orbit(kingTarget, kingAz - 0.15 * e, lerp(3.3, 3.8, e), lerp(0.95, 1.2, e));
        const target: Vec3 = [kingTarget[0], lerp(0.75, 0.4, ramp(t, kingFall.t0, kingContact)), kingTarget[2]];
        return pose(cam, target, 34, 0.55);
      }
      case "aftermath": {
        const e = easeInOut(ramp(local, 0, Math.min(len, 4.2)));
        const target: Vec3 = [lerp(kingTarget[0], kingTarget[0] * 0.35, e), lerp(0.5, 0, e), lerp(kingTarget[2], kingTarget[2] * 0.35, e)];
        const az = lerp(kingAz, winnerAz + 0.35, e);
        return pose(orbit(target, az, lerp(isMate ? 3.1 : 3.2, 10.5, e), lerp(isMate ? 0.8 : 1.4, 6.6, e)), target, 36, lerp(0.4, 0, e));
      }
      case "hold":
      default: {
        const target: Vec3 = [kingTarget[0] * 0.35, 0, kingTarget[2] * 0.35];
        return pose(orbit(target, winnerAz + 0.35 + s * 0.12, 10.5 + s * 0.4, 6.6), target, 36);
      }
    }
  }

  function shake(t: number): number {
    if (calm || impactTime === null) return 0;
    const a = t - impactTime;
    const b = t - kingContact;
    let amp = 0;
    if (a >= 0 && a < 1.5) amp += 0.22 * Math.exp(-a * 4);
    if (b >= 0 && b < 1) amp += 0.06 * Math.exp(-b * 5);
    return amp;
  }

  /* ---------------- overlay ---------------- */

  const intro = {
    white: game.info.white, black: game.info.black,
    whiteElo: game.info.whiteElo, blackElo: game.info.blackElo,
    meta: [game.info.site, game.info.date, game.info.timeControl].filter(Boolean).join(" · ") || null,
  };
  const matingLabel = matePly ? plyLabel(matePly) : null;
  const lastReal = plies[Math.min(real, P) - 1];
  const verb = stopVerb(ending.stopReason);
  const endDetail = isMate
    ? `Skakmat pada langkah ${matePly!.moveNumber} · ${matePly!.san}`
    : `${loserName} ${verb} setelah ${plyLabel(lastReal)}`;

  function overlayAt(t: number, segment: Segment): OverlayState {
    const ant = seg("anticipation");
    const after = seg("aftermath")!;
    const stop = seg("stop-beat");
    let letterbox = 0;
    if (ant) letterbox = window4(t, ant.start, ant.start + 0.7, after.start + 0.4, after.start + 1.6);
    else if (stop) letterbox = window4(t, stop.start, stop.start + 0.8, after.start + 0.4, after.start + 1.6);

    const introAlpha = window4(t, 0.5, 1.1, 3.2, 3.9);
    let ticker: OverlayState["ticker"] = null;
    if (["hyperlapse", "continuation", "buildup", "anticipation"].includes(segment.name)) {
      let idx = -1;
      for (let i = 0; i < P; i++) if (plyTimes[i] && plyTimes[i].start <= t) idx = i;
      if (segment.name === "anticipation") idx = mating - 1;
      if (idx >= 0) ticker = { alpha: segment.name === "anticipation" ? 1 - ramp(t, ant!.start, ant!.start + 0.6) : 0.9, text: plyLabel(plies[idx]) };
    }
    let caption: OverlayState["caption"] = null;
    if (stop) {
      const alpha = window4(t, stop.start + 0.3, stop.start + 0.9, stop.end - 0.5, stop.end);
      if (alpha > 0) {
        caption = {
          alpha,
          title: ending.stopReason === "unknown" || ending.stopReason === null ? "Partai asli berhenti di sini." : `${loserName} ${verb} di sini.`,
          detail: isMate ? "Stockfish meneruskan partai sampai skakmat." : game.info.termination,
        };
      }
    }
    let badge: OverlayState["badge"] = null;
    const cont = ending.kind === "engine-checkmate" ? stop : null;
    if (cont && impactTime !== null) {
      const alpha = window4(t, cont.end - 0.4, cont.end + 0.2, impactTime + 0.8, impactTime + 1.5);
      if (alpha > 0) badge = { alpha, text: "LANJUTAN STOCKFISH" };
    }
    const endAlpha = ramp(t, after.start + 1.8, after.start + 2.6);
    return {
      letterbox,
      intro: introAlpha > 0 ? { alpha: introAlpha, ...intro } : null,
      ticker,
      caption,
      badge,
      end: endAlpha > 0 ? { alpha: endAlpha, headline: `${winnerName} menang`, detail: endDetail, note: ending.note } : null,
    };
  }

  /* ---------------- efek ---------------- */

  const ant = seg("anticipation");
  const strike = seg("strike");
  const kingfall = seg("kingfall");
  const after = seg("aftermath")!;
  const stop = seg("stop-beat");
  const titleText = isMate ? "SKAKMAT" : "MENYERAH";
  const titleStart = after.start + (isMate ? 1.1 : 0.9);
  const matingId = ending.matingPieceId;

  interface BurstEvent extends Omit<Burst, "age"> { t: number; slow: number }
  const burstEvents: BurstEvent[] = [];
  plies.forEach((ply, index) => {
    const style = plyStyle[index];
    if (style === "hyper" && ply.capturedId === null) return;
    const p = squareToWorld(ply.to);
    const t = style === "hyper" ? captureContact[index] ?? plyTimes[index].end : plyTimes[index].end;
    if (style !== "strike") {
      burstEvents.push({ id: `land-${index}`, kind: "dust", origin: [p.x, 0.02, p.z], t, slow: 1, life: 1.4, strength: style === "hero" ? 0.4 : 0.2, seed: index * 7 + 1 });
      if (ply.capturedId !== null && style === "hero") {
        burstEvents.push({ id: `cap-${index}`, kind: "sparks", origin: [p.x, 0.4, p.z], t: captureContact[index], slow: 1, life: 0.9, strength: 0.35, seed: index * 7 + 2 });
      }
    }
  });
  if (impactTime !== null && matingTo) {
    burstEvents.push({ id: "impact-dust", kind: "dust", origin: [matingTo.x, 0.05, matingTo.z], t: impactTime, slow: 0.7, life: 3, strength: 1, seed: 101 });
    if (!calm) burstEvents.push({ id: "impact-sparks", kind: "sparks", origin: [matingTo.x, 0.3, matingTo.z], t: impactTime, slow: 0.7, life: 1.8, strength: 1, seed: 102 });
  }
  if (isMate && !calm) {
    burstEvents.push({ id: "shatter-embers", kind: "embers", origin: [kingFinal.x, 0.5, kingFinal.z], t: kingContact, slow: 0.55, life: 4.5, strength: 1, seed: 103 });
    burstEvents.push({ id: "shatter-dust", kind: "dust", origin: [kingFinal.x, 0.05, kingFinal.z], t: kingContact, slow: 0.6, life: 2.5, strength: 0.6, seed: 104 });
  } else {
    burstEvents.push({ id: "king-dust", kind: "dust", origin: [kingFinal.x + kingDir.x * 0.8, 0.03, kingFinal.z + kingDir.z * 0.8], t: kingContact, slow: 1, life: 2, strength: 0.45, seed: 105 });
  }
  toppleSpots.forEach((spot, i) => {
    if (i % 2 === 0) burstEvents.push({ id: `topple-${i}`, kind: "dust", origin: [spot.x, 0.03, spot.z], t: spot.t, slow: 1, life: 1, strength: 0.15, seed: 200 + i });
  });

  function fxAt(t: number, segment: Segment): FxState {
    const fx: FxState = {
      exposure: 1, bloom: 0.25, chroma: 0, vignette: 0.35, desaturate: 0, grain: 0.07, flash: 0, fade: 0,
      keyLight: 1, rimLight: 1, ambient: 1, kingLight: null, winnerLight: null,
      boardWaves: wavesAt(t), shockwaves: [], bursts: [], ghosts: [], beams: [], squareGlows: [],
      cracks: null, shatter: null, title3d: null,
    };
    fx.fade = 1 - smooth(ramp(t, 0, 0.6));

    if (stop) {
      const k = window4(t, stop.start, stop.start + 0.8, stop.end - 0.4, stop.end + (isMate ? 0.6 : 3));
      fx.desaturate = Math.max(fx.desaturate, 0.5 * k);
      fx.keyLight = lerp(1, 0.7, k);
      fx.vignette = lerp(0.35, 0.55, k);
    }
    if (segment.name === "continuation") fx.desaturate = 0.22;

    if (segment.name === "buildup") {
      for (let i = buildFrom; i < beforeEnd; i++) {
        const time = plyTimes[i];
        if (t < time.start || t > time.end + 0.4) continue;
        const ply = plies[i];
        const k = 1 - ramp(t, time.end, time.end + 0.4);
        fx.squareGlows.push({ square: ply.from, color: "white", intensity: 0.25 * k }, { square: ply.to, color: "white", intensity: 0.35 * k });
        if (ply.check && ply.checkedKingSquare && t > time.end - 0.05) {
          fx.squareGlows.push({ square: ply.checkedKingSquare, color: "red", intensity: 0.8 * Math.exp(-(t - time.end) * 2.5) });
        }
      }
    }

    if (ant && strike && matePly && impactTime !== null) {
      const a = ramp(t, ant.start, ant.start + 1.2);
      const before = t < impactTime;
      if (t >= ant.start && t < kingfall!.end) {
        const drain = before ? a : 1 - ramp(t, impactTime, after.end);
        fx.desaturate = Math.max(fx.desaturate, 0.72 * drain);
        fx.keyLight = lerp(1, 0.75, drain);
        fx.vignette = lerp(0.35, 0.6, drain);
        const pulse = 0.55 + 0.45 * Math.sin(t * 7);
        if (before) {
          fx.squareGlows.push({ square: matePly.to, color: "gold", intensity: 0.9 * a });
          fx.squareGlows.push({ square: ending.kingSquare, color: "red", intensity: 0.7 * a * pulse });
          fx.kingLight = { position: [kingFinal.x, 0.6, kingFinal.z], intensity: 0.4 * a * pulse };
        }
      }
      const tau = t - impactTime;
      if (tau >= 0) {
        if (!calm) {
          fx.flash = 0.55 * Math.exp(-tau * 12) * (tau < 1 ? 1 : 0);
          fx.chroma = 0.9 * Math.exp(-tau * 4);
        }
        fx.bloom = 0.25 + (calm ? 0.3 : 0.8) * Math.exp(-tau * 3.2);
        fx.exposure = 1 + (calm ? 0 : 0.12 * Math.exp(-tau * 6));
        if (tau < 1.4) {
          fx.shockwaves.push({ x: matingTo!.x, z: matingTo!.z, radius: 0.3 + tau * 8, thickness: 0.35 + tau * 0.6, alpha: Math.exp(-tau * 2.4), color: "gold" });
        }
        if (tau < 1.8) fx.squareGlows.push({ square: matePly.to, color: "gold", intensity: Math.exp(-tau * 1.5) });
      }
      // Garis serangan dari tiap pemberi skak ke raja.
      if (kingfall && t >= impactTime && t < kingContact + 0.6) {
        const alpha = ramp(t, impactTime + 0.2, impactTime + 0.7) * (1 - ramp(t, kingContact, kingContact + 0.6));
        for (const square of matePly.checkerSquares) {
          const p = squareToWorld(square);
          const spot = boards[P].find((s) => s.square === square);
          const h = spot ? PIECE_METRICS[spot.kind].height * 0.6 : 0.6;
          fx.beams.push({ from: [p.x, h, p.z], to: [kingFinal.x, 0.8, kingFinal.z], alpha, width: 0.06, color: "gold" });
        }
      }
      if (kingfall && t >= kingfall.start) {
        const k = ramp(t, kingfall.start, kingfall.start + 1.8);
        fx.cracks = { x: kingFinal.x, z: kingFinal.z, progress: easeOut(k), intensity: (0.88 + 0.12 * Math.sin(t * 9)) * (1 - ramp(t, after.start + 1, after.end)), seed: hash(ending.kingSquare) % 1000 };
        if (t < kingContact) fx.kingLight = { position: [kingFinal.x, 0.7, kingFinal.z], intensity: 0.5 + 0.5 * k };
        else fx.kingLight = { position: [kingFinal.x, 0.3, kingFinal.z], intensity: Math.max(0, 1 - ramp(t, kingContact, kingContact + 2.5)) };
        const c = t - kingContact;
        if (c >= 0 && !calm) {
          if (c < 1) fx.shockwaves.push({ x: kingFinal.x, z: kingFinal.z, radius: 0.2 + c * 4, thickness: 0.25 + c * 0.4, alpha: 0.8 * Math.exp(-c * 3), color: "red" });
          fx.flash = Math.max(fx.flash, 0.3 * Math.exp(-c * 10));
          fx.bloom = Math.max(fx.bloom, 0.25 + 0.7 * Math.exp(-c * 2.5));
          const king = tracks.get(ending.loserKingId)!;
          const contact = poseOf(king, kingContact - 1e-4, []);
          fx.shatter = {
            age: c * 0.55, kind: "k", color: ending.loser, position: contact.pos, rotation: contact.rot,
            impulse: [kingDir.x, 0.6, kingDir.z], seed: hash(ending.kingSquare + "s") % 10000,
          };
        }
      }
      // Ghost: gema gerak bidak penyerang.
      if (t >= strike.start + 0.35 * strike.end - 0.35 * strike.start && t <= impactTime + 0.05 && !calm) {
        const track = tracks.get(matePly.pieceId)!;
        for (let k = 1; k <= 7; k++) {
          const tg = t - k * 0.04;
          if (tg < strike.start + 0.4) break;
          const g = poseOf(track, tg, []);
          fx.ghosts.push({ kind: g.rest.kind, color: track.color, position: g.pos, rotation: g.rot, scale: g.scale, alpha: 0.45 * (1 - k / 8) } satisfies Ghost);
        }
      }
    }

    if (!isMate && stop) {
      const k = ramp(t, stop.start + 0.5, stop.start + 1.5) * (1 - ramp(t, after.end - 1, after.end));
      fx.kingLight = { position: [kingFinal.x, 0.9, kingFinal.z], intensity: 0.25 * k };
    }

    // Aftermath: cahaya emas untuk pemenang.
    if (t >= after.start) {
      const k = ramp(t, after.start + 0.6, after.start + 2.2);
      const matingTrack = matingId !== null ? tracks.get(matingId) : null;
      const hero = matingTrack ? poseOf(matingTrack, t, []).pos : null;
      if (hero) fx.winnerLight = { position: [hero[0], 1.4, hero[2]], intensity: k };
      fx.bloom = Math.max(fx.bloom, 0.25 + 0.15 * k);
    }

    // Judul 3D.
    if (t >= titleStart - 0.01) {
      const letters = [...titleText].map((_, i) => easeOut(ramp(t, titleStart + i * 0.13, titleStart + i * 0.13 + 0.38)));
      fx.title3d = { text: titleText, letters, shine: ramp(t, titleStart + 1.6, titleStart + 2.6) };
    }

    // Partikel aktif.
    for (const b of burstEvents) {
      const age = (t - b.t) * b.slow;
      if (age < 0 || age > b.life) continue;
      fx.bursts.push({ id: b.id, kind: b.kind, origin: b.origin, age, life: b.life, strength: b.strength, seed: b.seed });
    }
    return fx;
  }

  /* ---------------- cue audio ---------------- */

  const cues: AudioCue[] = [];
  const pan = (x: number) => clamp(x / BOARD_HALF, -1, 1) * 0.6;
  const addCue = (t: number, kind: AudioCueKind, gain: number, x = 0, pitch = 1) => {
    if (t < 0 || t > duration) return;
    cues.push({ t, kind, gain, pan: pan(x), pitch });
  };
  {
    const drops = trackList.map((tr) => ({ t: tr.events[0].t1, x: tr.events[0].end.pos[0] })).sort((a, b) => a.t - b.t);
    let last = -1;
    for (const d of drops) if (d.t - last > 0.11) { addCue(d.t, "drop", 0.45, d.x, 0.9 + rand() * 0.2); last = d.t; }
  }
  {
    let last = -1;
    plies.forEach((ply, index) => {
      const time = plyTimes[index];
      const style = plyStyle[index];
      if (style === "strike") return;
      const to = squareToWorld(ply.to);
      const gain = style === "hero" ? 0.85 : 0.5;
      if (time.end - last < 0.09) return;
      last = time.end;
      const kind: AudioCueKind = ply.rook ? "castle" : ply.capturedId !== null ? "capture" : "clack";
      addCue(kind === "capture" ? captureContact[index] ?? time.end : time.end, kind, gain, to.x, 0.92 + rand() * 0.16);
      if (ply.check && style === "hero") addCue(time.end + 0.05, "check", 0.6, to.x);
    });
  }
  if (ant && strike && impactTime !== null && matingTo) {
    addCue(ant.start, "riser", 0.7);
    addCue(ant.start + 0.55, "heartbeat", 0.8);
    addCue(ant.start + 1.4, "heartbeat", 0.9);
    addCue(strike.start + 0.45, "whoosh", 0.8, matingTo.x);
    addCue(impactTime - 0.32, "silence", 1);
    addCue(impactTime, "impact", 1, matingTo.x);
    addCue(kingfall!.start + 0.35, "crack", 0.7, kingFinal.x);
    addCue(kingfall!.start + 0.95, "crack", 0.85, kingFinal.x, 0.85);
    addCue(kingContact, calm ? "topple" : "shatter", 1, kingFinal.x);
  } else {
    addCue(stop!.start + 0.4, "resign", 0.6);
    addCue(kingContact, "topple", 0.9, kingFinal.x, 0.8);
  }
  {
    let last = -1;
    for (const tt of [...toppleTimes].sort((a, b) => a - b)) if (tt - last > 0.08) { addCue(tt, "topple", 0.45, 0, 0.9 + rand() * 0.25); last = tt; }
  }
  [...titleText].forEach((_, i) => addCue(titleStart + i * 0.13 + 0.38, i === titleText.length - 1 ? "title" : "drop", i === titleText.length - 1 ? 0.8 : 0.35, 0, 0.7));
  cues.sort((a, b) => a.t - b.t);

  /* ---------------- evaluate ---------------- */

  function segmentAt(t: number): Segment {
    for (const s of segments) if (t < s.end) return s;
    return segments[segments.length - 1];
  }

  const heroIds = new Set<number>([ending.loserKingId, ...(matingId !== null ? [matingId] : [])]);

  function evaluate(rawT: number): FrameState {
    const t = clamp(rawT, 0, duration);
    const segment = segmentAt(t);
    const waves = wavesAt(t);
    const dimK = ant && strike && impactTime !== null
      ? window4(t, ant.start, ant.start + 1, impactTime + 0.3, impactTime + 1.5) * 0.55
      : 0;
    const glowK = ramp(t, after.start + 0.6, after.start + 2.2);

    const pieces: PiecePose[] = trackList.map((track) => {
      const p = poseOf(track, t, waves);
      const isKing = track.id === ending.loserKingId;
      let heat = 0;
      if (isKing && kingfall) heat = ramp(t, kingfall.start + 0.1, kingfall.start + 1.6);
      if (isKing && segment.name === "buildup") {
        for (let i = buildFrom; i < beforeEnd; i++) {
          if (plies[i].check && plies[i].checkedKingSquare) {
            const dt = t - plyTimes[i].end;
            if (dt > 0 && dt < 1) heat = Math.max(heat, 0.25 * Math.exp(-dt * 3));
          }
        }
      }
      const winner = track.color === ending.winner;
      return {
        id: track.id,
        color: track.color,
        kind: p.rest.kind,
        visible: p.rest.visible,
        position: p.pos,
        rotation: p.rot,
        scale: p.scale,
        glow: winner && p.rest.onBoard ? glowK * (track.id === matingId ? 0.6 : 0.25) : 0,
        heat,
        dim: heroIds.has(track.id) ? 0 : dimK,
      };
    });

    const camera = cameraAt(t, segment);
    const amp = shake(t);
    let position = camera.position;
    let target = camera.target;
    if (amp > 0) {
      const ox = amp * (Math.sin(t * 47.3) * 0.6 + Math.sin(t * 91.7) * 0.4);
      const oy = amp * (Math.sin(t * 53.1 + 1.3) * 0.6 + Math.sin(t * 77.9) * 0.4);
      const oz = amp * Math.sin(t * 61.7 + 2.1) * 0.5;
      position = [position[0] + ox, position[1] + oy, position[2] + oz];
      target = [target[0] + ox * 0.5, target[1] + oy * 0.5, target[2] + oz * 0.5];
    }
    const minY = Math.abs(position[0]) < BOARD_HALF + 0.6 && Math.abs(position[2]) < BOARD_HALF + 0.6 ? 0.12 : TABLE_Y + 0.15;
    position = [position[0], Math.max(position[1], minY), position[2]];

    return {
      t,
      segment: segment.name,
      pieces,
      camera: { ...camera, position, target, roll: amp > 0 ? Math.sin(t * 37) * amp * 0.08 : 0 },
      fx: fxAt(t, segment),
      overlay: overlayAt(t, segment),
    };
  }

  return { duration, segments, cues, plyTimes, impactTime, evaluate };
}

function rotate(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [x, y, z] = v;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return [
    ix * qw - iw * qx - iy * qz + iz * qy,
    iy * qw - iw * qy - iz * qx + ix * qz,
    iz * qw - iw * qz - ix * qy + iy * qx,
  ];
}

/** Interpolasi quaternion sederhana (nlerp dengan arah terpendek). */
function slerpish(a: Quat, b: Quat, s: number): Quat {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  const q: [number, number, number, number] = [
    a[0] + (b[0] * sign - a[0]) * s,
    a[1] + (b[1] * sign - a[1]) * s,
    a[2] + (b[2] * sign - a[2]) * s,
    a[3] + (b[3] * sign - a[3]) * s,
  ];
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

