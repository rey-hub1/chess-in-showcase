"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard } from "@/components/Chessboard";
import { Icon } from "@/components/Icon";
import type { ReviewGame } from "@/lib/cinema/parse";
import { buildScoresheet } from "@/lib/cinema/scoresheet";

const noop = () => {};

export function ReplayDesk({ game, title, initialPly, onClose, children }: {
  game: ReviewGame;
  title: string;
  initialPly: number;
  onClose(): void;
  children: ReactNode;
}) {
  const { info, history } = game;
  const sheet = useMemo(() => buildScoresheet(history), [history]);
  const [ply, setPly] = useState(() => Math.min(Math.max(initialPly, 0), history.length));
  const [playing, setPlaying] = useState(false);
  const [momentsOnly, setMomentsOnly] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const current = sheet.steps[ply - 1];
  const listStop = momentsOnly
    ? sheet.moments.findLast((step) => step.ply <= ply)?.ply ?? sheet.moments[0]?.ply
    : ply || 1;
  const fen = current?.move.after ?? history[0].before;
  const { pieces, checkSquare, turn } = useMemo(() => {
    const position = new Chess(fen);
    const checked = position.inCheck();
    const side = position.turn();
    const pieces: Partial<Record<Square, string>> = {};
    let checkSquare: Square | null = null;
    for (const piece of position.board().flat()) {
      if (!piece) continue;
      pieces[piece.square] = `${piece.color}${piece.type}`;
      if (checked && piece.type === "k" && piece.color === side) checkSquare = piece.square;
    }
    return { pieces, checkSquare, turn: side };
  }, [fen]);

  useEffect(() => {
    const dialog = titleRef.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
    titleRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!playing) return;
    if (ply >= history.length) { setPlaying(false); return; }
    const timer = setTimeout(() => setPly(ply + 1), 850);
    return () => clearTimeout(timer);
  }, [playing, ply, history.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    function reveal() {
      if (!list) return;
      if (!ply) { list.scrollTop = 0; return; }
      const active = list.querySelector<HTMLElement>('[aria-current="step"]');
      if (!active) return;
      const top = active.offsetTop;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + active.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top + active.offsetHeight - list.clientHeight;
      }
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [ply, momentsOnly]);

  function seek(next: number) {
    setPlaying(false);
    setPly(Math.min(Math.max(next, 0), history.length));
  }

  function togglePlay() {
    if (!playing && ply === history.length) setPly(0);
    setPlaying(!playing);
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [data-square], [contenteditable=true]")) return;
    const inList = listRef.current?.contains(target);
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
        next = inList && momentsOnly ? sheet.moments.findLast((s) => s.ply < ply)?.ply ?? 0 : Math.max(0, ply - 1);
        break;
      case "ArrowRight":
        next = inList && momentsOnly ? sheet.moments.find((s) => s.ply > ply)?.ply ?? history.length : Math.min(history.length, ply + 1);
        break;
      case "Home": next = 0; break;
      case "End": next = history.length; break;
      case " ":
        if (target.closest("button, a")) return;
        event.preventDefault();
        if (!event.repeat) togglePlay();
        return;
      default: return;
    }
    event.preventDefault();
    seek(next);
    if (inList) (listRef.current?.querySelector<HTMLButtonElement>(`[data-ply="${next}"]`) ?? titleRef.current)?.focus({ preventScroll: true });
  }

  function cell(index: number | null) {
    if (index === null) return <span className="study-missing" aria-label="Tidak ada langkah">—</span>;
    const step = sheet.steps[index - 1];
    return <button data-ply={index} tabIndex={listStop === index ? 0 : -1} aria-label={`Lihat ${step.notation}`} aria-current={ply === index ? "step" : undefined}
      onClick={() => seek(index)}>{step.move.san}</button>;
  }

  return (
    <div className="study" onKeyDown={onKey}>
      <header className="study-heading">
        <h2 id="pgn-title" ref={titleRef} tabIndex={-1}>{title}</h2>
        {info.result !== "*" && <strong className="study-result" aria-label={`Hasil: ${info.result}`}>{info.result}</strong>}
        <button className="dialog-close" aria-label="Tutup" onClick={onClose}><Icon name="close" /></button>
        <div className="study-players">
            <span><i className="color-dot color-white" />{info.white}</span><em>vs.</em>
            <span><i className="color-dot color-black" />{info.black}</span>
        </div>
      </header>
      <div className="study-layout">
        <section className="study-stage" aria-label="Posisi dan pemutaran">
          <div className="replay-board">
            <Chessboard pieces={pieces} orientation="w" activeFrom={null} legalTargets={[]} hoverSquare={null}
              lastMove={current?.move ?? null} previewMove={null} checkSquare={checkSquare} dragFrom={null} dragX={null} dragY={null}
              interactive={false} onSquareDown={noop} onHover={noop} onDrop={noop} onLeave={noop} />
            <div className="study-caption" aria-live={playing ? "off" : "polite"} aria-atomic="true">
              <strong>{current?.notation ?? "Posisi awal"}</strong>
              <span>{current?.detail ?? `Giliran ${turn === "w" ? "putih" : "hitam"}. Pilih langkah atau tekan Putar.`}</span>
            </div>
          </div>
          <div className="study-timeline">
            <input className="replay-slider" type="range" min={0} max={history.length} value={ply} aria-label="Posisi dalam partai"
              aria-valuetext={current?.notation ?? "Posisi awal"} onChange={(event) => seek(Number(event.target.value))} />
            <span>{ply} / {history.length}</span>
          </div>
          <div className="replay-controls" role="group" aria-label="Kontrol pemutaran">
            <button aria-label="Awal" title="Awal (Home)" disabled={!ply} onClick={() => seek(0)}><Icon name="first" /></button>
            <button aria-label="Sebelumnya" title="Langkah sebelumnya (panah kiri)" disabled={!ply} onClick={() => seek(ply - 1)}><Icon name="prev" /></button>
            <button className="study-play" onClick={togglePlay}><Icon name={playing ? "pause" : "play"} size={16} />{playing ? "Jeda" : "Putar"}</button>
            <button aria-label="Berikutnya" title="Langkah berikutnya (panah kanan)" disabled={ply === history.length} onClick={() => seek(ply + 1)}><Icon name="next" /></button>
            <button aria-label="Akhir" title="Akhir (End)" disabled={ply === history.length} onClick={() => seek(history.length)}><Icon name="last" /></button>
          </div>
        </section>
        <section className="study-sheet" aria-label="Catatan partai">
          <div className="study-filters" role="group" aria-label="Tampilkan catatan">
            <button aria-pressed={!momentsOnly} onClick={() => setMomentsOnly(false)}>Notasi</button>
            <button aria-pressed={momentsOnly} onClick={() => setMomentsOnly(true)}>Momen penting <span>{sheet.moments.length}</span></button>
          </div>
          {!momentsOnly && <div className="study-columns" aria-hidden="true"><span>No.</span><span>Putih</span><span>Hitam</span></div>}
          <div key={momentsOnly ? "moments" : "notation"} ref={listRef} className="study-list">
            {momentsOnly ? (sheet.moments.length ? sheet.moments.map((step) => (
              <button key={step.ply} data-ply={step.ply} tabIndex={listStop === step.ply ? 0 : -1}
                className="study-moment" aria-label={`Lihat ${step.notation}, ${step.moment}`}
                aria-current={step.ply === ply ? "step" : undefined} onClick={() => seek(step.ply)}>
                <b>{step.notation}</b><span>{step.moment}</span>
              </button>
            )) : <p className="study-empty">Belum ada skak, tangkapan, rokade, atau promosi di partai ini.</p>) :
              sheet.rows.map((row) => <div key={row.number} className="study-row"><span>{row.number}.</span>{cell(row.w)}{cell(row.b)}</div>)}
          </div>
        </section>
      </div>
      {children}
    </div>
  );
}
