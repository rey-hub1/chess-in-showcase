// Suara film prosedural (WebAudio). Tidak ada berkas audio. Aman tanpa AudioContext.

import type { AudioCue } from "@/lib/cinema/types";

export interface CinemaAudio {
  fireCrossed(cues: readonly AudioCue[], prevT: number, t: number): void;
  setMuted(muted: boolean): void;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

let sharedContext: AudioContext | null = null;

/** Panggil di dalam klik pengguna supaya browser mengizinkan suara. */
export function unlockAudio(): AudioContext | null {
  try {
    if (!sharedContext) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      sharedContext = new Ctor();
    }
    void sharedContext.resume().catch(() => {});
    return sharedContext;
  } catch {
    return null;
  }
}

export function createCinemaAudio(): CinemaAudio {
  const ctx = unlockAudio();
  if (!ctx) return { fireCrossed() {}, setMuted() {}, suspend() {}, resume() {}, dispose() {} };

  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  let seed = 1;
  for (let i = 0; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = (seed / 2147483647) * 2 - 1; }

  const voices = new Set<AudioScheduledSourceNode>();
  const track = (node: AudioScheduledSourceNode) => { voices.add(node); node.onended = () => voices.delete(node); };

  function out(gain: number, pan: number) {
    const g = ctx!.createGain();
    g.gain.value = gain;
    const p = ctx!.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(master);
    return g;
  }
  function noise(dest: AudioNode, start: number, dur: number, type: BiquadFilterType, freq: number, q: number, peak: number, freqEnd?: number) {
    const src = ctx!.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx!.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, start);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(freqEnd, start + dur);
    filter.Q.value = q;
    const env = ctx!.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.01, dur / 4));
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(filter).connect(env).connect(dest);
    src.start(start, Math.random() * 0.5, dur + 0.05);
    track(src);
  }
  function tone(dest: AudioNode, start: number, dur: number, type: OscillatorType, f0: number, f1: number, peak: number, attack = 0.005) {
    const osc = ctx!.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), start + dur);
    const env = ctx!.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(peak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(env).connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.05);
    track(osc);
  }

  function play(cue: AudioCue) {
    const now = ctx!.currentTime + 0.01;
    const dest = out(cue.gain, cue.pan);
    const p = cue.pitch;
    switch (cue.kind) {
      case "drop":
      case "clack":
      case "topple":
        noise(dest, now, 0.08, "bandpass", 1900 * p, 4, 0.6);
        tone(dest, now, 0.12, "sine", 420 * p, 260 * p, 0.35);
        break;
      case "capture":
        noise(dest, now, 0.12, "bandpass", 1300 * p, 3, 0.9);
        tone(dest, now, 0.18, "triangle", 300 * p, 140, 0.4);
        noise(dest, now + 0.12, 0.25, "highpass", 2500, 1, 0.15);
        break;
      case "castle":
        noise(dest, now, 0.08, "bandpass", 1800, 4, 0.5);
        noise(dest, now + 0.09, 0.08, "bandpass", 1500, 4, 0.5);
        break;
      case "check":
        tone(dest, now, 0.5, "sine", 880, 860, 0.12, 0.02);
        break;
      case "riser":
        noise(dest, now, 2.1, "bandpass", 200, 2, 0.35, 3000);
        tone(dest, now, 2.1, "sawtooth", 55, 110, 0.08, 1.5);
        break;
      case "heartbeat":
        tone(dest, now, 0.18, "sine", 70, 40, 0.9);
        tone(dest, now + 0.22, 0.2, "sine", 62, 38, 0.7);
        break;
      case "silence":
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(master.gain.value, now);
        master.gain.linearRampToValueAtTime(0.05, now + 0.08);
        master.gain.linearRampToValueAtTime(muted ? 0 : 0.8, now + 0.34);
        break;
      case "whoosh":
        noise(dest, now, 0.6, "bandpass", 400, 1.5, 0.7, 4000);
        break;
      case "impact":
        tone(dest, now, 1.4, "sine", 90, 28, 1);
        noise(dest, now, 0.35, "lowpass", 3000, 0.7, 0.9, 200);
        noise(dest, now, 2.4, "lowpass", 900, 0.5, 0.25, 80);
        break;
      case "crack":
        for (let i = 0; i < 4; i++) noise(dest, now + i * 0.045, 0.04, "highpass", 3000 * p, 1, 0.5);
        break;
      case "shatter":
        noise(dest, now, 0.5, "highpass", 4000, 1, 0.8);
        for (let i = 0; i < 8; i++) tone(dest, now + i * 0.03, 0.6, "sine", 2400 + i * 610, 2000 + i * 500, 0.05);
        tone(dest, now, 0.8, "sine", 80, 35, 0.6);
        break;
      case "title":
        [110, 165, 220, 277].forEach((f) => tone(dest, now, 2.6, "triangle", f, f, 0.12, 0.08));
        break;
      case "resign":
        tone(dest, now, 2.5, "sine", 196, 190, 0.15, 0.4);
        break;
    }
  }

  let muted = false;
  return {
    fireCrossed(cues, prevT, t) {
      if (t <= prevT || t - prevT > 0.25) return;
      for (const cue of cues) {
        if (cue.t > t) break;
        if (cue.t > prevT) play(cue);
      }
    },
    setMuted(value) {
      muted = value;
      master.gain.setValueAtTime(value ? 0 : 0.8, ctx.currentTime);
    },
    suspend() { void ctx.suspend().catch(() => {}); },
    resume() { void ctx.resume().catch(() => {}); },
    dispose() {
      voices.forEach((v) => { try { v.stop(); } catch { /* sudah berhenti */ } });
      voices.clear();
      master.disconnect();
    },
  };
}
