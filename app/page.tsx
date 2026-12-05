"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Chess, type Square, type Move } from "chess.js";
import { Chessboard, boardRCToSquare, type ArrowMove } from "@/components/Chessboard";
import { PieceGlyph } from "@/components/PieceGlyph";
import { Icon } from "@/components/Icon";
import { PgnDialog, type PgnDialogHandle } from "@/components/cinema/PgnDialog";
import { unlockAudio } from "@/components/cinema/audio";
import { parsePgn } from "@/lib/cinema/parse";
import { createArenaGame, readArenaSession, writeArenaSession } from "@/lib/arena-session";
import type { CinemaRequest } from "@/lib/cinema/types";
import {
  DIFFICULTIES, cancelEngine, ensureEngine, getEngineStatus, onEngineStatus, queryBestMove,
  type DifficultyKey, type EngineBestMove, type EngineStatus,
} from "@/lib/engine";

// three.js hanya dimuat saat animasi dibuka.
const CheckmateCinema = dynamic(() => import("@/components/cinema/CheckmateCinema"), { ssr: false });

interface Preview extends EngineBestMove {
  candidateFen: string;
}

interface Score {
  cp: number;
  mate: number | null;
}

const LEVEL_COPY: Record<DifficultyKey, { description: string; bars: number }> = {
  santai: { description: "Lawan ringan untuk mencoba ide baru.", bars: 1 },
  serius: { description: "Lawan seimbang untuk menguji rencanamu.", bars: 2 },
  brutal: { description: "Kekuatan penuh. Periksa setiap ancaman.", bars: 3 },
};
const PIECE_NAMES: Record<string, string> = { q: "Menteri", r: "Benteng", b: "Gajah", n: "Kuda" };
const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const CAPTURE_ORDER = "qrbnp";

/** PGN lengkap dengan Result yang dihitung saat ini (undo tidak boleh memakai hasil lama). */
function pgnWithResult(game: Chess): string {
  const gameResult = game.isCheckmate() ? (game.turn() === "w" ? "0-1" : "1-0") : game.isDraw() ? "1/2-1/2" : "*";
  game.setHeader("Result", gameResult);
  return game.pgn();
}

function resultText(game: Chess): string | null {
  if (game.isCheckmate()) return game.turn() === "w" ? "Skakmat. Stockfish menang." : "Skakmat. Kamu menang!";
  if (game.isStalemate()) return "Seri karena stalemate.";
  if (game.isThreefoldRepetition()) return "Seri. Posisi berulang tiga kali.";
  if (game.isInsufficientMaterial()) return "Seri. Materi tidak cukup.";
  if (game.isDraw()) return "Permainan berakhir seri.";
  return null;
}

function EvalBar({ score, orientation }: { score: Score | null; orientation: "w" | "b" }) {
  const cp = score?.cp ?? 0;
  const mate = score?.mate ?? null;
  const whiteShare = mate !== null ? (mate > 0 ? 1 : 0) : 1 / (1 + Math.exp(-0.00368208 * cp));
  const label = !score ? "—" : mate !== null ? `${mate > 0 ? "" : "−"}M${Math.abs(mate)}` : `${cp >= 0 ? "+" : ""}${(cp / 100).toFixed(1)}`;
  return (
    <div className={`evalbar ${orientation === "b" ? "evalbar-flipped" : ""}`}
      role="img" aria-label={score ? `Evaluasi untuk putih: ${label}` : "Evaluasi belum tersedia"}
      title="Evaluasi posisi dari sudut pandang putih">
      <div className="evalbar-black" style={{ height: `${(1 - whiteShare) * 100}%` }} />
      <span className="evalbar-label">{label}</span>
    </div>
  );
}

function CapturedPieces({ moves, by }: { moves: Move[]; by: "w" | "b" }) {
  const captured = moves.filter((move) => move.color === by && move.captured)
    .map((move) => move.captured!).sort((a, b) => CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b));
  const material = moves.reduce((total, move) => {
    const capture = move.captured ? PIECE_VALUES[move.captured] ?? 0 : 0;
    const promotion = move.promotion ? (PIECE_VALUES[move.promotion] ?? 1) - 1 : 0;
    return total + (move.color === by ? 1 : -1) * (capture + promotion);
  }, 0);
  return (
    <div className="captured" aria-label={`${captured.length} bidak ditangkap${material > 0 ? `, keunggulan materi ${material}` : ""}`}>
      <span className="captured-pieces" aria-hidden="true">
        {captured.map((piece, index) => <PieceGlyph key={index} piece={`${by === "w" ? "b" : "w"}${piece}`} size="20px" />)}
      </span>
      {material > 0 && <span className="material-score">+{material}</span>}
    </div>
  );
}

export default function Home() {
  const [initialGame] = useState(createArenaGame);
  const gameRef = useRef(initialGame);
  const [sessionReady, setSessionReady] = useState(false);
  const [saveAvailable, setSaveAvailable] = useState(true);
  const [fen, setFen] = useState(() => gameRef.current.fen());
  const [moves, setMoves] = useState<Move[]>([]);
  const [orientation, setOrientation] = useState<"w" | "b">("w");
  const [focusMode, setFocusMode] = useState(false);
  const [arrivals, setArrivals] = useState<ArrowMove[]>([]);
  const [difficulty, setDifficulty] = useState<DifficultyKey>("serius");
  const [engineStatus, setEngineStatus] = useState<EngineStatus>("idle");
  const [selected, setSelected] = useState<Square | null>(null);
  const [drag, setDrag] = useState<{ from: Square; x: number; y: number } | null>(null);
  const [downPos, setDownPos] = useState<{ x: number; y: number } | null>(null);
  const [downSelected, setDownSelected] = useState<Square | null>(null);
  const [hover, setHover] = useState<Square | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewEnabled, setPreviewEnabled] = useState(true);
  const [thinking, setThinking] = useState(false);
  const [replyError, setReplyError] = useState(false);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [positionScore, setPositionScore] = useState<Score | null>(null);
  const moveListRef = useRef<HTMLDivElement>(null);
  const focusToggleRef = useRef<HTMLButtonElement>(null);
  const helpDialogRef = useRef<HTMLDialogElement>(null);
  const resetDialogRef = useRef<HTMLDialogElement>(null);
  const promotionDialogRef = useRef<HTMLDialogElement>(null);
  const pgnDialogRef = useRef<PgnDialogHandle>(null);
  const [cinema, setCinema] = useState<CinemaRequest | null>(null);
  const previewRequest = useRef(0);
  const gameVersion = useRef(0);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const game = gameRef.current;
  const lastMove = moves.at(-1) ?? null;
  const dragFrom = drag?.from ?? null;
  const activeFrom = dragFrom ?? selected;
  const result = resultText(game);
  const interactive = sessionReady && engineStatus === "ready" && !thinking && !promotion && !result && game.turn() === "w";

  const legalTargets = useMemo<Square[]>(() => {
    if (!activeFrom) return [];
    return new Chess(fen).moves({ square: activeFrom, verbose: true }).map((move) => move.to);
  }, [fen, activeFrom]);

  const pieces = useMemo(() => {
    const map: Partial<Record<Square, string>> = {};
    new Chess(fen).board().forEach((row, r) => row.forEach((piece, c) => {
      if (piece) map[boardRCToSquare(r, c)] = `${piece.color}${piece.type}`;
    }));
    return map;
  }, [fen]);

  const checkSquare = useMemo<Square | null>(() => {
    const position = new Chess(fen);
    if (!position.inCheck()) return null;
    return (Object.keys(pieces) as Square[]).find((square) => pieces[square] === `${position.turn()}k`) ?? null;
  }, [fen, pieces]);

  useEffect(() => {
    const saved = readArenaSession();
    if (saved) {
      gameRef.current = saved.game;
      syncGame();
      setOrientation(saved.settings.orientation);
      setDifficulty(saved.settings.difficulty);
      setPreviewEnabled(saved.settings.previewEnabled);
    }
    setSessionReady(true);
    const version = gameVersion.current;
    const unsubscribe = onEngineStatus(setEngineStatus);
    setEngineStatus(getEngineStatus());
    void ensureEngine().then(() => {
      if (saved && version === gameVersion.current && saved.game.turn() === "b" && !saved.game.isGameOver()) {
        void engineReply(saved.game.fen(), version, saved.settings.difficulty);
      }
    }).catch(() => {});
    return () => {
      unsubscribe();
      previewRequest.current++;
      gameVersion.current++;
      if (replyTimer.current) clearTimeout(replyTimer.current);
      cancelEngine();
    };
  }, []);

  useEffect(() => {
    if (!sessionReady) return;
    setSaveAvailable(writeArenaSession({ moves: moves.map((move) => move.lan), difficulty, orientation, previewEnabled }));
  }, [sessionReady, moves, difficulty, orientation, previewEnabled]);

  useEffect(() => {
    const list = moveListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [moves.length, focusMode]);

  useEffect(() => {
    if (!focusMode) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (activeFrom) {
        clearPointer();
        setSelected(null);
      } else {
        setFocusMode(false);
        focusToggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [focusMode, activeFrom]);

  useEffect(() => {
    const dialog = promotionDialogRef.current;
    if (promotion && dialog && !dialog.open) dialog.showModal();
    else if (!promotion && dialog?.open) dialog.close();
  }, [promotion]);

  useEffect(() => {
    const id = ++previewRequest.current;
    setPreview(null);
    setPreviewLoading(false);
    if (!previewEnabled || !activeFrom || !hover || !interactive || !legalTargets.includes(hover)) return;
    const timer = setTimeout(async () => {
      const candidate = new Chess(fen);
      try { candidate.move({ from: activeFrom, to: hover, promotion: "q" }); }
      catch { return; }
      if (candidate.isGameOver()) return;
      setPreviewLoading(true);
      const level = DIFFICULTIES[difficulty];
      const best = await queryBestMove(candidate.fen(), {
        depth: level.previewDepth, skill: level.skill, timeMs: level.previewTimeMs,
      });
      if (previewRequest.current !== id) return;
      setPreviewLoading(false);
      if (best) setPreview({ ...best, candidateFen: candidate.fen() });
    }, 55);
    return () => {
      clearTimeout(timer);
      previewRequest.current++;
    };
  }, [activeFrom, hover, fen, difficulty, interactive, legalTargets, previewEnabled]);

  function clearPointer() {
    setDrag(null);
    setDownPos(null);
    setDownSelected(null);
    setHover(null);
  }

  function invalidateSearch() {
    gameVersion.current++;
    previewRequest.current++;
    if (replyTimer.current) clearTimeout(replyTimer.current);
    replyTimer.current = null;
    cancelEngine();
    setPreview(null);
    setPreviewLoading(false);
    setReplyError(false);
    setArrivals([]);
    clearPointer();
  }

  function syncGame() {
    const current = gameRef.current;
    setFen(current.fen());
    setMoves(current.history({ verbose: true }));
  }

  function applyEngineMove(best: EngineBestMove, expectedFen: string, version: number) {
    const current = gameRef.current;
    if (gameVersion.current !== version || current.fen() !== expectedFen || current.turn() !== "b") return;
    try {
      const reply = current.move({ from: best.from as Square, to: best.to as Square, promotion: best.promotion ?? "q" });
      const travel: ArrowMove[] = [{ from: reply.from, to: reply.to }];
      if (reply.isKingsideCastle()) travel.push({ from: "h8", to: "f8" });
      if (reply.isQueensideCastle()) travel.push({ from: "a8", to: "d8" });
      setArrivals(travel);
    }
    catch { setReplyError(true); setThinking(false); return; }
    syncGame();
    setPositionScore({ cp: best.whiteCp, mate: best.whiteMate });
    setThinking(false);
  }

  async function engineReply(expectedFen: string, version: number, levelKey = difficulty) {
    setThinking(true);
    setReplyError(false);
    const level = DIFFICULTIES[levelKey];
    const best = await queryBestMove(expectedFen, {
      depth: level.moveDepth, skill: level.skill, timeMs: level.moveTimeMs,
    });
    if (gameVersion.current !== version || gameRef.current.fen() !== expectedFen) return;
    if (best) applyEngineMove(best, expectedFen, version);
    else { setThinking(false); setReplyError(true); }
  }

  function commit(from: Square, to: Square, promo?: string) {
    const current = gameRef.current;
    if (thinking || resultText(current) || engineStatus !== "ready" || current.turn() !== "w") return;
    const options = current.moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (!options.length) return;
    if (options.some((move) => move.promotion) && !promo) {
      clearPointer();
      setPromotion({ from, to });
      return;
    }
    try { current.move({ from, to, promotion: promo ?? "q" }); }
    catch { return; }
    const newFen = current.fen();
    const foreseen = preview?.candidateFen === newFen ? preview : null;
    invalidateSearch();
    const version = gameVersion.current;
    syncGame();
    setSelected(null);
    if (current.isGameOver()) {
      if (current.isCheckmate()) setPositionScore({ cp: 0, mate: 1 });
      else setPositionScore({ cp: 0, mate: null });
      return;
    }
    if (foreseen) {
      setPositionScore({ cp: foreseen.whiteCp, mate: foreseen.whiteMate });
      setThinking(true);
      replyTimer.current = setTimeout(() => {
        replyTimer.current = null;
        applyEngineMove(foreseen, newFen, version);
      }, 80);
    } else void engineReply(newFen, version);
  }

  function newGame() {
    invalidateSearch();
    gameRef.current = createArenaGame();
    syncGame();
    setSelected(null);
    setPromotion(null);
    setThinking(false);
    setPositionScore(null);
    resetDialogRef.current?.close();
  }

  function undoTurn() {
    if (!gameRef.current.history().length) return;
    invalidateSearch();
    const current = gameRef.current;
    do { current.undo(); } while (current.turn() === "b" && current.history().length);
    syncGame();
    setSelected(null);
    setPromotion(null);
    setThinking(false);
    setPositionScore(null);
  }

  async function retryEngine() {
    setReplyError(false);
    try {
      await ensureEngine();
      if (gameRef.current.turn() === "b" && !gameRef.current.isGameOver()) {
        void engineReply(gameRef.current.fen(), gameVersion.current);
      }
    } catch { setReplyError(true); }
  }

  function onSquareDown(square: Square, x: number, y: number) {
    if (!interactive) return;
    setHover(square);
    if (selected && square !== selected && legalTargets.includes(square)) {
      commit(selected, square);
      return;
    }
    const piece = game.get(square);
    if (piece?.color === "w") {
      setDrag({ from: square, x, y });
      setDownPos({ x, y });
      setDownSelected(selected);
    } else setSelected(null);
  }

  function onHover(square: Square | null, x: number, y: number) {
    if (drag) setDrag({ ...drag, x, y });
    setHover(square);
  }

  function onDrop(square?: Square | null, x?: number, y?: number) {
    if (!drag) return;
    const from = drag.from;
    const target = square !== undefined ? square : hover;
    const moved = downPos !== null && Math.hypot((x ?? drag.x) - downPos.x, (y ?? drag.y) - downPos.y) > 8;
    clearPointer();
    if (target && legalTargets.includes(target)) {
      commit(from, target);
      return;
    }
    if (!moved) setSelected(selected === from && downSelected === from ? null : from);
  }

  function onSquareActivate(square: Square) {
    if (!interactive) return;
    clearPointer();
    setHover(square);
    if (selected && legalTargets.includes(square)) commit(selected, square);
    else setSelected(game.get(square)?.color === "w" && selected !== square ? square : null);
  }

  function downloadPgn() {
    const blob = new Blob([pgnWithResult(gameRef.current)], { type: "application/x-chess-pgn" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "chess-in.pgn";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function reviewMoves(ply: number) {
    clearPointer();
    pgnDialogRef.current?.review(pgnWithResult(gameRef.current), ply);
  }

  function playCinema(request: CinemaRequest) {
    unlockAudio();
    clearPointer();
    setCinema(request);
  }

  function playArenaCinema() {
    const parsed = parsePgn(pgnWithResult(gameRef.current));
    if (parsed.ok) playCinema({ game: parsed.game, preference: "mate" });
  }

  let statusText = "Giliranmu.";
  let statusDetail = "Pilih bidak putih dan buat langkah pertamamu.";
  if (result) {
    statusText = result;
    statusDetail = "Tinjau jejak langkah atau mulai partai baru.";
  } else if (engineStatus === "idle" || engineStatus === "loading") {
    statusText = "Menyiapkan lawan…";
    statusDetail = "Stockfish sedang dimuat. Sebentar lagi papan siap dimainkan.";
  } else if (engineStatus === "error" || replyError) {
    statusText = "Engine perlu dicoba lagi.";
    statusDetail = "Posisimu tetap aman. Muat ulang engine untuk melanjutkan.";
  } else if (thinking) {
    statusText = "Stockfish berpikir…";
    statusDetail = "Lawanmu sedang mencari balasan terbaik.";
  } else if (game.inCheck()) {
    statusText = "Skak. Lindungi rajamu.";
    statusDetail = "Pindahkan raja, tutup serangan, atau tangkap bidak penyerang.";
  } else if (lastMove) statusDetail = `Stockfish baru memainkan ${lastMove.san}. Pilih langkah balasanmu.`;

  const pairs: [string, string][] = [];
  for (let i = 0; i < moves.length; i += 2) pairs.push([moves[i].san, moves[i + 1]?.san ?? ""]);
  const engineReady = engineStatus === "ready";
  const engineFailed = engineStatus === "error" || replyError;
  const engineLabel = engineFailed ? "Engine terputus" : engineReady ? "Engine siap" : "Memuat engine";
  const displayedScore = preview ? { cp: preview.whiteCp, mate: preview.whiteMate } : positionScore;
  const moveNumber = result ? Math.ceil(moves.length / 2) : Math.floor(moves.length / 2) + 1;
  const statusActions = engineFailed && !result
    ? <button className="btn btn-light" onClick={() => void retryEngine()}>Coba lagi <Icon name="arrow" size={15} /></button>
    : result && <div className="status-actions">
      {game.isCheckmate() && <button className="btn btn-light" onClick={playArenaCinema}><Icon name="film" size={15} /> Putar animasi 3D</button>}
      <button className="btn btn-light" onClick={newGame}>Main lagi <Icon name="arrow" size={15} /></button>
    </div>;

  function playerRow(color: "w" | "b") {
    const human = color === "w";
    const active = human ? interactive : thinking;
    const detail = result ? "Partai selesai" : human
      ? engineFailed ? "Menunggu engine" : interactive ? game.inCheck() ? "Rajamu dalam skak" : "Giliranmu melangkah" : "Menunggu giliran"
      : thinking ? "Mencari balasan…" : !engineReady || engineFailed ? engineLabel : `Tantangan ${DIFFICULTIES[difficulty].label.toLowerCase()}`;
    return (
      <div className={`player-row ${active ? "player-active" : ""}`}>
        <span className={`avatar ${human ? "avatar-you" : "avatar-engine"}`}><Icon name={human ? "user" : "bot"} size={20} /></span>
        <div className="player-info"><strong>{human ? "Kamu" : <>Stockfish <span className="version-tag">18</span></>}</strong><span>{detail}</span></div>
        <CapturedPieces moves={moves} by={color} />
        <span className="player-color"><span className={`color-dot ${human ? "color-white" : "color-black"}`} /> {human ? "Putih" : "Hitam"}</span>
      </div>
    );
  }

  return (
    <main className={focusMode ? "page focused-arena" : "page"}>
      <header className="topbar">
        <a className="brand" href="/" aria-label="chess.in, beranda">
          <span className="brand-mark"><PieceGlyph piece="wn" size="31px" /></span>
          <span>chess<span className="brand-dot">.in</span></span>
        </a>
        <nav className="top-nav" aria-label="Navigasi utama">
          <span className="nav-active" aria-current="page"><Icon name="board" size={15} /> Arena</span>
          <button onClick={() => pgnDialogRef.current?.openImport()}><Icon name="film" size={16} /> Animasi 3D</button>
          <button onClick={() => helpDialogRef.current?.showModal()}><Icon name="book" size={16} /> Cara main</button>
        </nav>
        <div className={`engine-badge ${engineFailed ? "engine-badge-error" : ""}`}>
          <span className={`live-dot ${!engineReady && !engineFailed ? "live-dot-pending" : ""}`} />
          {engineLabel}
        </div>
      </header>

      <section className="arena-intro" aria-labelledby="arena-title">
        <div className="arena-heading">
          <h1 id="arena-title">{focusMode ? <>Meja <em>fokus.</em></> : <>Temukan langkah <em>terbaikmu.</em></>}</h1>
          {focusMode && <p className="focus-readout" role="status">
            <span>{statusText}</span><span>Langkah {moveNumber}{lastMove && <> · Terakhir: <b>{lastMove.san}</b></>}</span>
          </p>}
        </div>
        <div className="arena-tools">
          {!focusMode && <span className="time-note"><Icon name="clock" size={16} /> Tanpa batas waktu</span>}
          <button ref={focusToggleRef} className="focus-toggle" aria-keyshortcuts={focusMode ? "Escape" : undefined}
            onClick={() => {
              clearPointer();
              setSelected(null);
              setFocusMode((value) => !value);
            }}>
            <Icon name={focusMode ? "collapse" : "expand"} size={16} />
            {focusMode ? "Keluar fokus" : "Mode fokus"}
          </button>
          {!focusMode && <a className="settings-shortcut" href="#tantangan"><Icon name="tune" size={16} /> Atur latihan</a>}
        </div>
      </section>
      {focusMode && statusActions && <div className="focus-actions">{statusActions}</div>}

      <div className="layout">
        <section className="board-col" aria-label="Arena permainan">
          {playerRow(orientation === "w" ? "b" : "w")}
          <div className="board-with-eval">
            <EvalBar score={displayedScore} orientation={orientation} />
            <div className="board-frame">
              <Chessboard pieces={pieces} orientation={orientation} activeFrom={activeFrom}
                legalTargets={interactive ? legalTargets : []} hoverSquare={hover} lastMove={lastMove} arrivals={arrivals}
                previewMove={preview ? { from: preview.from as Square, to: preview.to as Square } : null}
                checkSquare={checkSquare} dragFrom={dragFrom} dragX={drag?.x ?? null} dragY={drag?.y ?? null}
                interactive={interactive} onSquareDown={onSquareDown} onHover={onHover} onDrop={onDrop}
                onLeave={() => setHover(null)} onCancel={() => { clearPointer(); setSelected(null); }} onSquareActivate={onSquareActivate} />
            </div>
          </div>
          {playerRow(orientation)}
          <div className="board-controls">
            <button className="btn btn-subtle" onClick={undoTurn} disabled={!moves.length || !!promotion}><Icon name="back" size={17} /> Urungkan</button>
            <button className="btn btn-subtle" onClick={() => { clearPointer(); setArrivals([]); setOrientation((value) => value === "w" ? "b" : "w"); }}><Icon name="flip" size={17} /> Balik papan</button>
            <button className="btn btn-primary" onClick={() => moves.length ? resetDialogRef.current?.showModal() : newGame()}><Icon name="plus" size={17} /> Game baru</button>
          </div>
          <p className={`board-caption ${!saveAvailable ? "save-warning" : ""}`}>
            <Icon name={saveAvailable ? "shield" : "download"} size={14} />
            {!sessionReady ? "Papan lokal" : !saveAvailable ? "Simpan otomatis tidak tersedia. Unduh PGN untuk menyimpan." : moves.length ? "Partai tersimpan di browser ini." : "Langkahmu akan tersimpan di browser ini."}
          </p>
        </section>

        <aside className="side" aria-label="Pengaturan dan catatan permainan">
          <section className={`status-card ${result ? "status-card-result" : ""}`} aria-label="Status permainan">
            <div role="status" aria-live="polite"><h2>{statusText}</h2><p>{statusDetail}</p></div>
            {!focusMode && statusActions}
            <div className="status-card-footer"><span><span className={thinking ? "thinking-dot" : "status-dot"} /> {result ? "Partai selesai" : game.turn() === "w" ? "Putih bermain" : "Hitam bermain"}</span><span>Langkah <b>{String(moveNumber).padStart(2, "0")}</b></span></div>
          </section>

          <section className="settings-card" aria-labelledby="tantangan">
            <div className="section-heading"><h2 id="tantangan" tabIndex={-1}>Pilih tantanganmu</h2><span className="level-bars" aria-hidden="true">{[1, 2, 3].map((bar) => <i key={bar} className={bar <= LEVEL_COPY[difficulty].bars ? "bar-on" : ""} />)}</span></div>
            <div className="level-picker" role="group" aria-label="Tingkat kesulitan">
              {(Object.keys(DIFFICULTIES) as DifficultyKey[]).map((key) => <button key={key} aria-pressed={difficulty === key}
                className={difficulty === key ? "level-selected" : ""} disabled={!!promotion || (game.turn() === "b" && !result && !engineFailed)}
                onClick={() => {
                  if (key === difficulty) return;
                  previewRequest.current++;
                  cancelEngine();
                  setPreview(null);
                  setPreviewLoading(false);
                  setDifficulty(key);
                }}>
                {DIFFICULTIES[key].label}</button>)}
            </div>
            <p className="level-description">{LEVEL_COPY[difficulty].description}</p>
            <div className="preview-setting">
              <span className="preview-icon"><Icon name="spark" size={20} /></span>
              <div><label htmlFor="preview-toggle">Intip langkah</label><p>Lihat balasan sebelum melangkah.</p></div>
              <button id="preview-toggle" className="switch" role="switch" aria-checked={previewEnabled} aria-label="Intip langkah"
                onClick={() => setPreviewEnabled((value) => !value)}><span /></button>
            </div>
            {previewEnabled && <div className={`preview-hint ${preview ? "preview-hint-active" : ""}`}>
              <span className="preview-indicator" />
              <p>{preview ? <>Stockfish akan membalas <strong>{preview.from} → {preview.to}</strong>.</> : previewLoading ? "Membaca kemungkinan balasan…" : "Tahan bidak di atas tujuan. Panah emas menandai balasan lawan."}</p>
            </div>}
          </section>

          <section className="moves-card">
            <div className="section-heading"><h2>Jejak langkah</h2><span className="count-badge">{moves.length} langkah</span></div>
            <div className="moves-columns" aria-hidden="true"><span>No.</span><span><span className="color-dot color-white" /> Putih</span><span><span className="color-dot color-black" /> Hitam</span></div>
            {pairs.length ? (
              <div className="move-list" ref={moveListRef} role="log" aria-label="Riwayat langkah" aria-live="off">
                {pairs.map(([white, black], index) => <div key={index} className="move-row">
                  <span className="move-num">{index + 1}.</span>
                  {[white, black].map((san, side) => {
                    const ply = index * 2 + side + 1;
                    return san ? <button key={side} className={ply === moves.length ? "move-latest" : ""}
                      aria-label={`Tinjau ${index + 1}. ${side ? "Hitam" : "Putih"} ${san}`} onClick={() => reviewMoves(ply)}>{san}</button> : <span key={side}>—</span>;
                  })}
                </div>)}
              </div>
            ) : <div className="moves-empty"><p>Langkah pertamamu akan tercatat di sini.</p></div>}
            <div className="scoresheet-actions">
              <button onClick={() => moves.length ? reviewMoves(0) : pgnDialogRef.current?.openExample()}>
                <Icon name={moves.length ? "replay" : "book"} size={15} /> {moves.length ? "Tinjau partai" : "Partai contoh"}
              </button>
              <button onClick={downloadPgn} disabled={!moves.length}><Icon name="download" size={15} /> Unduh PGN</button>
            </div>
          </section>
        </aside>
      </div>

      <footer className="footer"><span>Ruang kecil untuk pikiran besar.</span><span><span className="live-dot" /> Berjalan lokal di browsermu</span></footer>

      <dialog ref={helpDialogRef} className="dialog help-dialog" aria-labelledby="help-title">
        <button className="dialog-close" aria-label="Tutup cara main" onClick={() => helpDialogRef.current?.close()}><Icon name="close" /></button>
        <span className="dialog-emblem"><PieceGlyph piece="wn" size="46px" /></span>
        <p className="eyebrow">SELAMAT DATANG DI ARENA</p><h2 id="help-title">Satu papan. Banyak kemungkinan.</h2>
        <div className="help-step"><span>01</span><div><h3>Buat langkahmu</h3><p>Kamu bermain putih. Klik bidak lalu tujuannya, atau geser dan lepaskan. Titik menunjukkan langkah yang legal.</p></div></div>
        <div className="help-step"><span>02</span><div><h3>Baca balasannya</h3><p>Aktifkan Intip langkah, pilih bidak, lalu arahkan ke kotak tujuan. Panah emas memperlihatkan balasan Stockfish. Jika kamu melangkah ke sana, balasan itu yang dimainkan.</p></div></div>
        <div className="help-step"><span>03</span><div><h3>Belajar dengan tenang</h3><p>Ubah tantangan, urungkan satu giliran, atau simpan permainan sebagai PGN. Bar evaluasi menunjukkan siapa yang unggul; nilai positif memihak putih.</p></div></div>
        <p className="help-keyboard">Gunakan panah untuk berpindah kotak, lalu Enter atau Spasi untuk melangkah. Esc membatalkan pilihan. Di Mode fokus, tekan Esc saat tidak ada bidak terpilih untuk kembali ke arena.</p>
        <button className="btn btn-primary" onClick={() => helpDialogRef.current?.close()}>Siap, ayo main <Icon name="arrow" size={17} /></button>
      </dialog>

      <dialog ref={resetDialogRef} className="dialog reset-dialog" aria-labelledby="reset-title">
        <span className="dialog-emblem"><Icon name="plus" size={30} /></span><h2 id="reset-title">Mulai cerita baru?</h2><p>Permainan saat ini akan direset. Kamu bisa menyimpannya sebagai PGN sebelum memulai lagi.</p>
        <div className="dialog-actions"><button className="btn btn-subtle" onClick={() => resetDialogRef.current?.close()}>Lanjut main</button><button className="btn btn-primary" onClick={newGame}>Ya, game baru</button></div>
      </dialog>

      <dialog ref={promotionDialogRef} className="dialog promo-dialog" aria-labelledby="promotion-title" onCancel={() => setPromotion(null)}>
        <p className="eyebrow">SAMPAI DI UJUNG PAPAN</p><h2 id="promotion-title">Naik pangkat.</h2><p>Pilih bidak baru untuk pionmu.</p>
        <div className="promo-row">{(["q", "r", "b", "n"] as const).map((piece) => <button key={piece} onClick={() => {
          if (!promotion) return;
          const { from, to } = promotion;
          setPromotion(null);
          commit(from, to, piece);
        }}><PieceGlyph piece={`w${piece}`} size="52px" /><span>{PIECE_NAMES[piece]}</span></button>)}</div>
        <button className="btn btn-subtle" onClick={() => setPromotion(null)}>Batal</button>
      </dialog>
      <PgnDialog ref={pgnDialogRef} onPlay={playCinema} />
      {cinema && <CheckmateCinema request={cinema} onClose={() => setCinema(null)} />}
    </main>
  );
}
