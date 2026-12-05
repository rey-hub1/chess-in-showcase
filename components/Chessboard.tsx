"use client";

import { useId, useRef, useState, type CSSProperties } from "react";
import type { Square } from "chess.js";
import { PieceGlyph } from "./PieceGlyph";

export const FILES = "abcdefgh";

export function squareToRC(sq: Square, orientation: "w" | "b"): { r: number; c: number } {
  const f = FILES.indexOf(sq[0]);
  const rank = Number(sq[1]);
  return {
    r: orientation === "w" ? 8 - rank : rank - 1,
    c: orientation === "w" ? f : 7 - f,
  };
}

export function rcToSquare(r: number, c: number, orientation: "w" | "b"): Square {
  const f = orientation === "w" ? c : 7 - c;
  const rank = orientation === "w" ? 8 - r : r + 1;
  return (FILES[f] + rank) as Square;
}

/** board() chess.js selalu berorientasi putih: baris 0 = rank 8 */
export function boardRCToSquare(r: number, c: number): Square {
  return (FILES[c] + (8 - r)) as Square;
}

const PIECE_NAMES: Record<string, string> = {
  k: "raja", q: "menteri", r: "benteng", b: "gajah", n: "kuda", p: "pion",
};

export interface ArrowMove {
  from: Square;
  to: Square;
}

interface ChessboardProps {
  pieces: Partial<Record<Square, string>>;
  orientation: "w" | "b";
  activeFrom: Square | null;
  legalTargets: Square[];
  hoverSquare: Square | null;
  lastMove: ArrowMove | null;
  arrivals?: ArrowMove[];
  previewMove: ArrowMove | null;
  checkSquare: Square | null;
  dragFrom: Square | null;
  dragX: number | null;
  dragY: number | null;
  interactive: boolean;
  onSquareDown: (sq: Square, x: number, y: number) => void;
  onHover: (sq: Square | null, x: number, y: number) => void;
  onDrop: (sq?: Square | null, x?: number, y?: number) => void;
  onLeave: () => void;
  onCancel?: () => void;
  onSquareActivate?: (sq: Square) => void;
}

function arrowCoords(from: Square, to: Square, orientation: "w" | "b") {
  const a = squareToRC(from, orientation);
  const b = squareToRC(to, orientation);
  const x1 = a.c * 100 + 50;
  const y1 = a.r * 100 + 50;
  let x2 = b.c * 100 + 50;
  let y2 = b.r * 100 + 50;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const shorten = 40;
  x2 -= (dx / len) * shorten;
  y2 -= (dy / len) * shorten;
  return { x1, y1, x2, y2 };
}

export function Chessboard(props: ChessboardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pointerId = useRef<number | null>(null);
  const [focusSquare, setFocusSquare] = useState<Square>("e2");
  const arrowId = useId().replace(/:/g, "");
  const {
    pieces, orientation, activeFrom, legalTargets, hoverSquare,
    lastMove, previewMove, checkSquare, dragFrom, dragX, dragY,
    interactive, onSquareDown, onHover, onDrop, onLeave, onCancel, onSquareActivate,
  } = props;

  const locate = (clientX: number, clientY: number) => {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return { sq: null, x, y };
    const c = Math.min(7, Math.floor((x / rect.width) * 8));
    const r = Math.min(7, Math.floor((y / rect.height) * 8));
    return { sq: rcToSquare(r, c, orientation), x, y };
  };

  const squares: { sq: Square; r: number; c: number }[] = [];
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) squares.push({ sq: rcToSquare(r, c, orientation), r, c });

  const last = lastMove ? arrowCoords(lastMove.from, lastMove.to, orientation) : null;
  const prev = previewMove ? arrowCoords(previewMove.from, previewMove.to, orientation) : null;

  return (
    <div
      ref={ref}
      className="cb"
      role="group"
      aria-label={onSquareActivate ? "Papan catur. Gunakan tombol panah untuk berpindah kotak, Enter atau spasi untuk memilih bidak dan tujuan." : "Papan tinjauan. Gunakan tombol panah untuk membaca kotak."}
      style={{ cursor: interactive ? dragFrom ? "grabbing" : "grab" : "default" }}
      onPointerMove={(e) => {
        if (pointerId.current !== null && e.pointerId !== pointerId.current) return;
        const hit = locate(e.clientX, e.clientY);
        onHover(hit ? hit.sq : null, hit ? hit.x : 0, hit ? hit.y : 0);
      }}
      onPointerUp={(e) => {
        if (pointerId.current !== e.pointerId) return;
        pointerId.current = null;
        const hit = locate(e.clientX, e.clientY);
        onDrop(hit ? hit.sq : null, hit ? hit.x : 0, hit ? hit.y : 0);
        if (ref.current?.hasPointerCapture(e.pointerId)) ref.current.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={(e) => {
        if (pointerId.current !== e.pointerId) return;
        pointerId.current = null;
        onCancel?.();
        onLeave();
      }}
      onLostPointerCapture={(e) => {
        if (pointerId.current !== e.pointerId) return;
        pointerId.current = null;
        onCancel?.();
        onLeave();
      }}
      onPointerLeave={() => {
        if (pointerId.current === null) onLeave();
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!interactive || e.button !== 0 || !e.isPrimary || pointerId.current !== null) return;
        const hit = locate(e.clientX, e.clientY);
        if (!hit?.sq) return;
        pointerId.current = e.pointerId;
        setFocusSquare(hit.sq);
        onHover(hit.sq, hit.x, hit.y);
        onSquareDown(hit.sq, hit.x, hit.y);
        // Tangkap pointer supaya drag tidak putus saat kursor keluar papan.
        try { ref.current?.setPointerCapture(e.pointerId); } catch { /* abaikan */ }
      }}
    >
      {squares.map(({ sq, r, c }) => {
        const light = (r + c) % 2 === 0;
        const piece = sq === dragFrom ? undefined : pieces[sq];
        const isTarget = legalTargets.includes(sq);
        const squarePiece = pieces[sq];
        const arrival = props.arrivals?.find((move) => move.to === sq);
        const origin = arrival && squareToRC(arrival.from, orientation);
        const label = squarePiece
          ? `${sq}, ${PIECE_NAMES[squarePiece[1]]} ${squarePiece[0] === "w" ? "putih" : "hitam"}`
          : `${sq}, kosong`;
        const cls = [
          "cb-sq",
          light ? "cb-light" : "cb-dark",
          sq === activeFrom ? "cb-active" : "",
          sq === hoverSquare && isTarget ? "cb-hover" : "",
          lastMove && (sq === lastMove.from || sq === lastMove.to) ? "cb-last" : "",
          sq === checkSquare ? "cb-check" : "",
        ].join(" ");
        return (
          <div
            key={sq}
            className={cls}
            role="button"
            tabIndex={focusSquare === sq ? 0 : -1}
            data-square={sq}
            aria-label={`${label}${isTarget ? ", langkah legal" : ""}${sq === checkSquare ? ", skak" : ""}`}
            aria-pressed={sq === activeFrom}
            aria-disabled={!interactive}
            onFocus={() => {
              setFocusSquare(sq);
              const rect = ref.current?.getBoundingClientRect();
              if (rect) onHover(sq, ((c + 0.5) * rect.width) / 8, ((r + 0.5) * rect.height) / 8);
            }}
            onKeyDown={(e) => {
              const direction: Record<string, [number, number]> = {
                ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
              };
              const step = direction[e.key];
              if (step) {
                e.preventDefault();
                const nextR = Math.max(0, Math.min(7, r + step[0]));
                const nextC = Math.max(0, Math.min(7, c + step[1]));
                const next = rcToSquare(nextR, nextC, orientation);
                setFocusSquare(next);
                ref.current?.querySelector<HTMLDivElement>(`[data-square="${next}"]`)?.focus();
              } else if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (interactive && !e.repeat) onSquareActivate?.(sq);
              } else if (e.key === "Escape" && activeFrom) {
                e.preventDefault();
                onCancel?.();
                onLeave();
              }
            }}
          >
            {c === 0 && <span className="cb-coord rank" aria-hidden="true">{orientation === "w" ? 8 - r : r + 1}</span>}
            {r === 7 && <span className="cb-coord file" aria-hidden="true">{FILES[orientation === "w" ? c : 7 - c]}</span>}
            {piece && (origin ? <span className="cb-arrival" style={{
              "--from-x": `${(origin.c - c) * 100}%`,
              "--from-y": `${(origin.r - r) * 100}%`,
            } as CSSProperties}><PieceGlyph piece={piece} /></span> : <PieceGlyph piece={piece} />)}
            {isTarget && <span className={piece ? "cb-ring" : "cb-dot"} />}
          </div>
        );
      })}
      <svg className="cb-arrows" viewBox="0 0 800 800" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <marker id={`${arrowId}-last`} markerWidth="5" markerHeight="5" refX="3.6" refY="2.5" orient="auto">
            <path d="M0,0 L5,2.5 L0,5 Z" fill="#66966f" />
          </marker>
          <marker id={`${arrowId}-prev`} markerWidth="5" markerHeight="5" refX="3.6" refY="2.5" orient="auto">
            <path d="M0,0 L5,2.5 L0,5 Z" fill="#d6a43c" />
          </marker>
        </defs>
        {last && (
          <line x1={last.x1} y1={last.y1} x2={last.x2} y2={last.y2}
            stroke="#66966f" strokeWidth={16} opacity={0.75} markerEnd={`url(#${arrowId}-last)`} strokeLinecap="round" />
        )}
        {prev && (
          <line x1={prev.x1} y1={prev.y1} x2={prev.x2} y2={prev.y2}
            className="cb-preview-arrow"
            stroke="#d6a43c" strokeWidth={16} opacity={0.9}
            strokeDasharray="22 14" markerEnd={`url(#${arrowId}-prev)`} strokeLinecap="round" />
        )}
      </svg>
      {dragFrom && dragX !== null && dragY !== null && pieces[dragFrom] && (
        <div className="cb-drag" style={{ transform: `translate(${dragX}px, ${dragY}px)` }}>
          <PieceGlyph piece={pieces[dragFrom]!} size="92%" />
        </div>
      )}
    </div>
  );
}
