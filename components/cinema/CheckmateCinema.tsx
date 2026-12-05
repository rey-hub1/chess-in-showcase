"use client";

// Pemutar sinema skakmat 3D: <dialog> layar penuh berisi kanvas WebGL,
// kanvas teks film, dan HUD. Dimuat lewat next/dynamic hanya saat dibuka.

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { createDirector } from "@/lib/cinema/director";
import { findMateLine } from "@/lib/cinema/finish";
import { buildCinemaGame } from "@/lib/cinema/game";
import type { CinemaRequest, Director, MateLine } from "@/lib/cinema/types";
import { createCinemaAudio, type CinemaAudio } from "./audio";
import { drawOverlay, resetOverlay } from "./overlay";
import type { CinemaStage } from "./stage/contracts";
import { createStage } from "./stage/stage";

function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function CheckmateCinema({ request, onClose }: { request: CinemaRequest; onClose(): void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageHostRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef(0);
  const playingRef = useRef(true);
  const seekRef = useRef<((t: number) => void) | null>(null);
  const audioRef = useRef<CinemaAudio | null>(null);
  const [loading, setLoading] = useState("Menyiapkan panggung…");
  const [error, setError] = useState<string | null>(null);
  const [director, setDirector] = useState<Director | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [idle, setIdle] = useState(false);
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    let stage: CinemaStage | null = null;
    let raf = 0;
    let cancelled = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Kanvas WebGL milik run ini saja. Strict Mode menjalankan efek dua kali; berbagi
    // satu kanvas membuat dispose run pertama mematikan konteks run kedua.
    const canvas = document.createElement("canvas");
    canvas.className = "cinema-gl";
    canvas.setAttribute("aria-hidden", "true");
    stageHostRef.current?.appendChild(canvas);
    const lost = (event: Event) => {
      event.preventDefault();
      if (!cancelled) setError("Grafis browser terputus. Tutup lalu putar lagi.");
    };
    canvas.addEventListener("webglcontextlost", lost);

    (async () => {
      const { game: parsed, preference } = request;
      let line: MateLine | null = null;
      let engineFailed = false;
      if (parsed.finalStatus === "no-mate" && preference === "mate") {
        setLoading("Stockfish menyelesaikan partai…");
        line = await findMateLine(parsed, {
          signal: abort.signal,
          onProgress: (p) => setLoading(`Stockfish menyelesaikan partai… percobaan ${p.attempt} dari ${p.attempts}`),
        });
        if (abort.signal.aborted) return;
        engineFailed = !line;
      }
      const game = buildCinemaGame(parsed, line, { engineFailed });
      const dir = createDirector(game, { reducedMotion: reduced });
      setLoading("Menyiapkan panggung…");
      const text = textRef.current!;
      stage = await createStage(canvas, game, { quality: "auto" });
      if (cancelled) { stage.dispose(); return; }
      const ctx = text.getContext("2d")!;
      audioRef.current = createCinemaAudio();

      const resize = () => {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        stage!.resize(w, h, dpr);
        text.width = Math.round(w * dpr);
        text.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        resetOverlay(ctx);
        draw();
      };
      const draw = () => {
        const frame = dir.evaluate(timeRef.current);
        stage!.render(frame);
        drawOverlay(ctx, frame.overlay, canvas.clientWidth, canvas.clientHeight);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      seekRef.current = (t: number) => {
        timeRef.current = Math.min(Math.max(t, 0), dir.duration);
        setTime(timeRef.current);
        draw();
      };

      const beats: [number, string][] = [
        [0.5, `Partai dimulai: ${game.info.white} melawan ${game.info.black}.`],
        ...(dir.impactTime !== null ? [[dir.impactTime, "Skakmat."] as [number, string]] : []),
        [dir.segments.find((s) => s.name === "aftermath")!.start + 2, `${game.ending.winner === "w" ? game.info.white : game.info.black} menang.`],
      ];
      let last = performance.now();
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        if (playingRef.current && !document.hidden) {
          const prev = timeRef.current;
          const next = Math.min(prev + dt, dir.duration);
          timeRef.current = next;
          audioRef.current?.fireCrossed(dir.cues, prev, next);
          const beat = beats.find(([bt]) => bt > prev && bt <= next);
          if (beat) setAnnounce(beat[1]);
          setTime(next);
          if (next >= dir.duration) { playingRef.current = false; setPlaying(false); }
        }
        draw();
      };
      setDirector(dir);
      setLoading("");
      raf = requestAnimationFrame(loop);

      if (process.env.NODE_ENV !== "production") {
        (window as unknown as Record<string, unknown>).__cinema = {
          duration: dir.duration,
          seek: (t: number) => seekRef.current?.(t),
          pause: () => { playingRef.current = false; setPlaying(false); },
          play: () => { playingRef.current = true; setPlaying(true); },
          frame: () => dir.evaluate(timeRef.current),
          stats: () => stage?.stats(),
        };
      }
      abort.signal.addEventListener("abort", () => observer.disconnect());
    })().catch((e: unknown) => {
      if (cancelled) return;
      setLoading("");
      setError(e instanceof Error && /WebGL/i.test(e.message)
        ? "Perangkat atau browser ini tidak mendukung WebGL2, jadi animasi 3D tidak bisa diputar."
        : "Animasi gagal disiapkan. Coba tutup lalu putar lagi.");
    });

    return () => {
      cancelled = true;
      abort.abort();
      cancelAnimationFrame(raf);
      canvas.removeEventListener("webglcontextlost", lost);
      stage?.dispose();
      canvas.remove();
      audioRef.current?.dispose();
      audioRef.current = null;
      delete (window as unknown as Record<string, unknown>).__cinema;
    };
  }, [request]);

  // HUD menghilang saat menonton, muncul lagi saat pointer bergerak.
  useEffect(() => {
    if (!playing) { setIdle(false); return; }
    let timer = setTimeout(() => setIdle(true), 2500);
    const wake = () => { setIdle(false); clearTimeout(timer); timer = setTimeout(() => setIdle(true), 2500); };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => { clearTimeout(timer); window.removeEventListener("pointermove", wake); window.removeEventListener("keydown", wake); };
  }, [playing]);

  function togglePlay() {
    if (!director) return;
    if (!playingRef.current && timeRef.current >= director.duration) timeRef.current = 0;
    playingRef.current = !playingRef.current;
    setPlaying(playingRef.current);
    if (playingRef.current) audioRef.current?.resume();
  }
  function replay() {
    seekRef.current?.(0);
    playingRef.current = true;
    setPlaying(true);
  }
  function toggleMute() {
    setMuted((m) => { audioRef.current?.setMuted(!m); return !m; });
  }

  const finished = !!director && time >= director.duration;

  return (
    <dialog ref={dialogRef} className={`cinema ${idle ? "cinema-idle" : ""}`} aria-label="Animasi skakmat 3D"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (e.key === " " && target.tagName !== "BUTTON" && target.tagName !== "INPUT") { e.preventDefault(); togglePlay(); }
        else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && target.tagName !== "INPUT") {
          e.preventDefault();
          seekRef.current?.(timeRef.current + (e.key === "ArrowLeft" ? -5 : 5));
        } else if (e.key.toLowerCase() === "m" && !e.metaKey && !e.ctrlKey) toggleMute();
      }}>
      <div ref={stageHostRef} className="cinema-host" />
      <canvas ref={textRef} className="cinema-text" aria-hidden="true" />
      <p className="sr-only" aria-live="polite">{announce}</p>

      {(loading || error) && <div className="cinema-status" role={error ? "alert" : "status"}>
        {!error && <span className="cinema-spinner" aria-hidden="true" />}
        <p>{error ?? loading}</p>
        {error && <button className="btn btn-light" onClick={onClose}>Tutup</button>}
      </div>}

      <div className="cinema-top">
        <button className="cinema-icon" onClick={toggleMute} aria-label={muted ? "Nyalakan suara" : "Matikan suara"} aria-pressed={muted}>
          <Icon name={muted ? "mute" : "volume"} size={20} />
        </button>
        <button className="cinema-icon" onClick={onClose} aria-label="Tutup animasi"><Icon name="close" size={20} /></button>
      </div>

      {director && <div className="cinema-hud">
        <div className="cinema-bar">
          <button className="cinema-icon" onClick={togglePlay} aria-label={playing ? "Jeda" : "Putar"}>
            <Icon name={playing ? "pause" : "play"} size={20} />
          </button>
          <div className="cinema-scrub">
            <input type="range" min={0} max={director.duration} step={0.01} value={time}
              aria-label="Posisi animasi" aria-valuetext={`${formatTime(time)} dari ${formatTime(director.duration)}`}
              onChange={(e) => seekRef.current?.(Number(e.target.value))} />
            {director.impactTime !== null && <span className="cinema-tick" style={{ left: `${(director.impactTime / director.duration) * 100}%` }} aria-hidden="true" />}
          </div>
          {finished
            ? <span className="cinema-end-actions">
              <button className="btn btn-primary" onClick={replay} autoFocus><Icon name="replay" size={16} /> Putar ulang</button>
              <button className="btn btn-light" onClick={onClose}>Tutup</button>
            </span>
            : <span className="cinema-time">{formatTime(time)} / {formatTime(director.duration)}</span>}
        </div>
      </div>}
    </dialog>
  );
}
