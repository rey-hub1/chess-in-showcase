// Singleton Stockfish (WASM) yang berjalan di Web Worker.
// Satu pencarian aktif; query terbaru menunggu bestmove dari pencarian
// yang dihentikan supaya balasan preview lama tidak masuk ke giliran baru.

export type DifficultyKey = "santai" | "serius" | "brutal";

export const DIFFICULTIES: Record<
  DifficultyKey,
  { label: string; skill: number; previewDepth: number; moveDepth: number; previewTimeMs: number; moveTimeMs: number }
> = {
  santai: { label: "Santai", skill: 4, previewDepth: 10, moveDepth: 14, previewTimeMs: 80, moveTimeMs: 180 },
  serius: { label: "Serius", skill: 11, previewDepth: 12, moveDepth: 16, previewTimeMs: 100, moveTimeMs: 300 },
  brutal: { label: "Brutal", skill: 20, previewDepth: 12, moveDepth: 18, previewTimeMs: 150, moveTimeMs: 550 },
};

export interface EngineBestMove {
  from: string;
  to: string;
  promotion?: string;
  /** centipawn dari sudut pandang PUTIH */
  whiteCp: number;
  /** jarak mate dari sudut pandang putih (positif = putih menang), null bila bukan mate */
  whiteMate: number | null;
}

export type EngineStatus = "idle" | "loading" | "ready" | "error";

let worker: Worker | null = null;
let status: EngineStatus = "idle";
const statusListeners = new Set<(s: EngineStatus) => void>();
let bootPromise: Promise<void> | null = null;
let bootResolve: (() => void) | null = null;
let bootReject: ((e: unknown) => void) | null = null;
let bootTimer: ReturnType<typeof setTimeout> | null = null;

interface SearchRequest {
  fen: string;
  depth: number;
  skill: number;
  timeMs: number;
  cacheKey: string;
  resolve: ((move: EngineBestMove | null) => void) | null;
  timer: ReturnType<typeof setTimeout> | null;
  cancelled: boolean;
  info: { depth: number; cp: number | null; mate: number | null };
}

let activeSearch: SearchRequest | null = null;
let pendingSearch: SearchRequest | null = null;
let lastSkill = -1;
const moveCache = new Map<string, EngineBestMove>();
const MAX_CACHED_MOVES = 96;

function setStatus(s: EngineStatus) {
  status = s;
  statusListeners.forEach((l) => l(s));
}

export function getEngineStatus(): EngineStatus {
  return status;
}

export function onEngineStatus(listener: (s: EngineStatus) => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function send(cmd: string) {
  if (!worker) return false;
  try {
    worker.postMessage(cmd);
    return true;
  } catch (error) {
    failEngine(error);
    return false;
  }
}

function settleSearch(search: SearchRequest, move: EngineBestMove | null) {
  const resolve = search.resolve;
  search.resolve = null;
  resolve?.(move);
}

function failEngine(error: unknown) {
  const reject = bootReject;
  if (bootTimer) clearTimeout(bootTimer);
  bootTimer = null;
  bootPromise = null;
  bootResolve = null;
  bootReject = null;
  if (worker) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    worker = null;
  }
  if (activeSearch) {
    if (activeSearch.timer) clearTimeout(activeSearch.timer);
    settleSearch(activeSearch, null);
    activeSearch = null;
  }
  if (pendingSearch) {
    settleSearch(pendingSearch, null);
    pendingSearch = null;
  }
  lastSkill = -1;
  moveCache.clear();
  setStatus("error");
  reject?.(error);
}

function startPendingSearch() {
  if (activeSearch || !pendingSearch || !worker || status !== "ready") return;
  const search = pendingSearch;
  pendingSearch = null;
  activeSearch = search;
  search.timer = setTimeout(() => {
    if (activeSearch === search) {
      failEngine(new Error("engine search timeout"));
    }
  }, 30000);
  if (search.skill !== lastSkill) {
    if (!send(`setoption name Skill Level value ${search.skill}`)) return;
    lastSkill = search.skill;
  }
  if (!send(`position fen ${search.fen}`)) return;
  send(`go depth ${search.depth} movetime ${search.timeMs}`);
}

function stopActiveSearch() {
  if (!activeSearch || activeSearch.cancelled) return;
  activeSearch.cancelled = true;
  settleSearch(activeSearch, null);
  send("stop");
}

function handleLine(line: string) {
  if (line === "uciok" && status === "loading") {
    send("isready");
    return;
  }
  if (line === "readyok" && status === "loading") {
    const resolve = bootResolve;
    if (bootTimer) clearTimeout(bootTimer);
    bootTimer = null;
    bootPromise = null;
    bootResolve = null;
    bootReject = null;
    setStatus("ready");
    resolve?.();
    return;
  }
  const search = activeSearch;
  if (!search) return;
  const info = /info depth (\d+).*?\bscore (cp|mate) (-?\d+)/.exec(line);
  if (info && !search.cancelled) {
    const depth = Number(info[1]);
    if (depth >= search.info.depth) {
      search.info = {
        depth,
        cp: info[2] === "cp" ? Number(info[3]) : null,
        mate: info[2] === "mate" ? Number(info[3]) : null,
      };
    }
    return;
  }
  if (line.startsWith("bestmove")) {
    if (search.timer) clearTimeout(search.timer);
    activeSearch = null;
    const move = /^bestmove ([a-h][1-8])([a-h][1-8])([qrbn])?\b/.exec(line);
    if (!search.cancelled && move) {
      const sign = search.fen.split(" ")[1] === "b" ? -1 : 1;
      const bestMove: EngineBestMove = {
        from: move[1],
        to: move[2],
        promotion: move[3],
        whiteCp: search.info.cp !== null ? search.info.cp * sign : 0,
        whiteMate: search.info.mate !== null ? search.info.mate * sign : null,
      };
      moveCache.set(search.cacheKey, bestMove);
      if (moveCache.size > MAX_CACHED_MOVES) {
        const oldest = moveCache.keys().next().value;
        if (oldest !== undefined) moveCache.delete(oldest);
      }
      settleSearch(search, bestMove);
    } else {
      settleSearch(search, null);
    }
    startPendingSearch();
  }
}

export function ensureEngine(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (status === "ready") return Promise.resolve();
  if (bootPromise) return bootPromise;
  const promise = new Promise<void>((resolve, reject) => {
    bootResolve = resolve;
    bootReject = reject;
  });
  bootPromise = promise;
  try {
    setStatus("loading");
    const w = new Worker("/engine/stockfish.js");
    worker = w;
    w.onmessage = (event: MessageEvent) => {
      if (worker !== w) return;
      String(event.data).split(/\r?\n/).forEach((line) => handleLine(line.trim()));
    };
    w.onerror = () => {
      if (worker === w) failEngine(new Error("worker error"));
    };
    w.onmessageerror = () => {
      if (worker === w) failEngine(new Error("worker message error"));
    };
    bootTimer = setTimeout(() => {
      if (worker === w && status === "loading") {
        failEngine(new Error("engine timeout"));
      }
    }, 25000);
    send("uci");
  } catch (error) {
    failEngine(error);
  }
  return promise;
}

/** Hentikan pencarian yang sedang berjalan (mis. saat new game). */
export function cancelEngine() {
  if (pendingSearch) {
    settleSearch(pendingSearch, null);
    pendingSearch = null;
  }
  stopActiveSearch();
}

export function queryBestMove(
  fen: string,
  opts: { depth: number; skill: number; timeMs?: number }
): Promise<EngineBestMove | null> {
  return new Promise((resolve) => {
    if (!worker || status !== "ready") {
      resolve(null);
      return;
    }
    const timeMs = opts.timeMs ?? 300;
    const cacheKey = `${opts.skill}:${opts.depth}:${timeMs}:${fen}`;
    const cached = moveCache.get(cacheKey);
    if (cached) {
      cancelEngine();
      resolve(cached);
      return;
    }
    if (pendingSearch) settleSearch(pendingSearch, null);
    pendingSearch = {
      fen,
      depth: opts.depth,
      skill: opts.skill,
      timeMs,
      cacheKey,
      resolve,
      timer: null,
      cancelled: false,
      info: { depth: -1, cp: null, mate: null },
    };
    stopActiveSearch();
    startPendingSearch();
  });
}

/* -------------------------------------------------------------------------- */
/* Engine samping                                                             */
/* -------------------------------------------------------------------------- */

export interface SideEngine {
  /** Satu pencarian sekaligus; null bila gagal, timeout, atau sudah di-dispose. */
  query(fen: string, opts: { depth: number; skill: number; timeMs: number }): Promise<EngineBestMove | null>;
  dispose(): void;
}

/**
 * Worker Stockfish terpisah untuk pekerjaan panjang (mis. menyelesaikan partai
 * untuk animasi). Tidak berbagi state dengan singleton permainan.
 */
export function createSideEngine(): SideEngine {
  let w: Worker | null = null;
  let ready: Promise<boolean> | null = null;
  let onLine: ((line: string) => void) | null = null;
  let skill = -1;

  const post = (cmd: string) => { try { w?.postMessage(cmd); } catch { /* worker mati */ } };

  function boot(): Promise<boolean> {
    if (ready) return ready;
    ready = new Promise<boolean>((resolve) => {
      if (typeof window === "undefined") { resolve(false); return; }
      try {
        w = new Worker("/engine/stockfish.js");
      } catch {
        resolve(false);
        return;
      }
      const timer = setTimeout(() => resolve(false), 25000);
      onLine = (line) => {
        if (line === "uciok") post("isready");
        else if (line === "readyok") { clearTimeout(timer); onLine = null; resolve(true); }
      };
      w.onmessage = (event: MessageEvent) => {
        String(event.data).split(/\r?\n/).forEach((line) => onLine?.(line.trim()));
      };
      w.onerror = () => { clearTimeout(timer); resolve(false); };
      post("uci");
    });
    return ready;
  }

  return {
    async query(fen, opts) {
      if (!(await boot()) || !w) return null;
      return new Promise<EngineBestMove | null>((resolve) => {
        const info = { cp: null as number | null, mate: null as number | null };
        const sign = fen.split(" ")[1] === "b" ? -1 : 1;
        const timer = setTimeout(() => { onLine = null; resolve(null); }, opts.timeMs + 10000);
        onLine = (line) => {
          const score = /\bscore (cp|mate) (-?\d+)/.exec(line);
          if (score) {
            info.cp = score[1] === "cp" ? Number(score[2]) : null;
            info.mate = score[1] === "mate" ? Number(score[2]) : null;
            return;
          }
          if (!line.startsWith("bestmove")) return;
          clearTimeout(timer);
          onLine = null;
          const move = /^bestmove ([a-h][1-8])([a-h][1-8])([qrbn])?\b/.exec(line);
          resolve(move ? {
            from: move[1], to: move[2], promotion: move[3],
            whiteCp: (info.cp ?? 0) * sign, whiteMate: info.mate !== null ? info.mate * sign : null,
          } : null);
        };
        if (opts.skill !== skill) { post(`setoption name Skill Level value ${opts.skill}`); skill = opts.skill; }
        post(`position fen ${fen}`);
        post(`go depth ${opts.depth} movetime ${opts.timeMs}`);
      });
    },
    dispose() {
      onLine?.("bestmove (none)");
      onLine = null;
      if (w) { w.onmessage = null; w.onerror = null; w.terminate(); w = null; }
      ready = Promise.resolve(false);
    },
  };
}
