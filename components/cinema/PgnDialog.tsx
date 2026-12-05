"use client";

// Impor dan pemutar partai tidak menyentuh permainan di arena.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { ReplayDesk } from "@/components/cinema/ReplayDesk";
import { EXAMPLE_PGN } from "@/lib/cinema/examples";
import { stopVerb } from "@/lib/cinema/game";
import { readPgn, type ReviewGame } from "@/lib/cinema/parse";
import type { CinemaRequest, EndingPreference } from "@/lib/cinema/types";

type Review = { data: ReviewGame; origin: "arena" | "import" | "example"; ply: number };

export interface PgnDialogHandle {
  openImport(): void;
  openExample(): void;
  review(pgn: string, ply: number): void;
}

export const PgnDialog = forwardRef<PgnDialogHandle, { onPlay(request: CinemaRequest): void }>(function PgnDialog({ onPlay }, ref) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const importTitleRef = useRef<HTMLHeadingElement>(null);
  const importRequest = useRef<AbortController | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [fileError, setFileError] = useState("");
  const [preference, setPreference] = useState<EndingPreference>("mate");
  const draft = useMemo(() => (text.trim() ? readPgn(text) : null), [text]);
  const parsed = review?.data.cinema;
  const game = parsed?.ok ? parsed.game : null;
  const loser = game ? (game.winner === "w" ? game.info.black : game.info.white) : "";
  const draftError = fileError || (draft && !draft.ok ? draft.message : "");

  useEffect(() => {
    if (!review && dialogRef.current?.open) {
      dialogRef.current.scrollTop = 0;
      importTitleRef.current?.focus({ preventScroll: true });
    }
  }, [review]);

  function updateDraft(value: string) {
    importRequest.current?.abort();
    setFileError("");
    setText(value);
  }

  function present(data: ReviewGame, origin: Review["origin"], ply = 0) {
    importRequest.current?.abort();
    setReview({ data, origin, ply });
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }

  useImperativeHandle(ref, () => ({
    openImport() {
      setReview(null);
      dialogRef.current?.showModal();
    },
    openExample() {
      const example = readPgn(EXAMPLE_PGN);
      if (example.ok) present(example, "example");
    },
    review(pgn, atPly) {
      const arena = readPgn(pgn);
      if (arena.ok) present(arena, "arena", atPly);
    },
  }), []);

  function close() {
    dialogRef.current?.close();
  }

  async function loadLink() {
    const controller = new AbortController();
    importRequest.current = controller;
    setLinkError("");
    setLoading(true);
    try {
      const response = await fetch(`/api/chess-com?url=${encodeURIComponent(link)}`, { signal: controller.signal });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || typeof data.pgn !== "string") throw new Error(data.error || "Partai tidak bisa dimuat.");
      const imported = readPgn(data.pgn);
      if (!imported.ok) throw new Error(imported.message);
      setText(data.pgn);
      present(imported, "import");
    } catch (error) {
      if (!controller.signal.aborted) setLinkError(error instanceof Error ? error.message : "Partai tidak bisa dimuat.");
    } finally {
      if (importRequest.current === controller) {
        importRequest.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <dialog ref={dialogRef} className={`dialog pgn-dialog${review ? " study-dialog" : ""}`} aria-labelledby="pgn-title" onClose={() => {
      setReview(null);
      importRequest.current?.abort();
    }}>
      {review ? <ReplayDesk game={review.data} initialPly={review.ply} onClose={close}
        title={review.origin === "arena" ? "Tinjau partaimu." : review.data.info.event ?? "Tinjau partai."}>
        {game && game.finalStatus !== "checkmate" && <div className="pgn-options" role="radiogroup" aria-label="Akhir animasi">
          <label><input type="radio" name="replay-ending" checked={preference === "mate"} onChange={() => setPreference("mate")} /><span><b>Sampai skakmat</b> Stockfish meneruskan langkah setelah {loser} {stopVerb(game.stopReason)}.</span></label>
          <label><input type="radio" name="replay-ending" checked={preference === "original"} onChange={() => setPreference("original")} /><span><b>Seperti aslinya</b> Tanpa langkah tambahan.</span></label>
        </div>}
        <div className="dialog-actions replay-actions">
          {review.origin === "arena" ? <button className="btn btn-subtle" onClick={close}>Kembali ke arena</button> :
            <button className="btn btn-subtle" onClick={() => setReview(null)}>Ganti partai</button>}
          {(review.origin !== "arena" || game) && <button className="btn btn-primary" disabled={!game} onClick={() => { if (game) { close(); onPlay({ game, preference }); } }}><Icon name="film" size={16} /> Animasi 3D</button>}
        </div>
        {review.origin !== "arena" && parsed && !parsed.ok && <p className="replay-note">{parsed.message}</p>}
      </ReplayDesk> : <>
        <button className="dialog-close" aria-label="Tutup" onClick={close}><Icon name="close" /></button>
        <span className="dialog-emblem"><Icon name="film" size={30} /></span>
        <h2 id="pgn-title" ref={importTitleRef} tabIndex={-1}>Buka partai.</h2>
        <p>Gunakan link Chess.com, tempel notasi PGN, atau buka file untuk menelusuri langkah di papan.</p>
        <label className="import-label" htmlFor="chess-link">Link pertandingan Chess.com</label>
        <div className="import-link"><input id="chess-link" type="url" value={link} onChange={(e) => { importRequest.current?.abort(); setLink(e.target.value); setLinkError(""); }} placeholder="https://www.chess.com/game/live/..." /><button className="btn btn-primary" disabled={loading || !link.trim()} onClick={loadLink}>{loading ? "Memuat…" : "Muat"}</button></div>
        {linkError && <p className="pgn-error" role="alert">{linkError}</p>}
        <p className="import-divider">atau gunakan PGN</p>
        <textarea id="pgn-input" className="pgn-input" value={text} onChange={(e) => updateDraft(e.target.value)} spellCheck={false} placeholder={'[White "..."]\n[Black "..."]\n\n1. e4 e5 2. Nf3 ...'} aria-label="PGN partai" aria-invalid={draft?.ok === false} aria-describedby={draftError ? "pgn-error" : undefined} />
        <div className="pgn-tools"><button type="button" className="pgn-link" onClick={() => updateDraft(EXAMPLE_PGN)}>Pakai contoh</button><label className="pgn-link"><Icon name="upload" size={14} /> Buka file .pgn<input type="file" accept=".pgn,text/plain" className="sr-only" onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          try { updateDraft(await file.text()); }
          catch { setFileError("File tidak bisa dibaca. Coba tempel teks PGN."); }
        }} /></label></div>
        {draftError && <p id="pgn-error" className="pgn-error" role="status">{draftError}</p>}
        {draft?.ok && <div className="pgn-summary"><strong>{draft.info.white} vs {draft.info.black}</strong><span>{draft.history.length} langkah</span></div>}
        <div className="dialog-actions"><button className="btn btn-subtle" onClick={close}>Batal</button><button className="btn btn-primary" disabled={!draft?.ok} onClick={() => { if (draft?.ok) present(draft, "import"); }}><Icon name="play" size={16} /> Putar ulang</button></div>
      </>}
    </dialog>
  );
});
