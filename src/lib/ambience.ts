// Makes the calm sounds in the browser from noise, so there are no sound files to ship or license.
import type { AmbientId } from "./ambienceModel.ts";

const FADE = 1.6;

type Stop = () => void;
interface Engine { ctx: AudioContext; master: GainNode; stop: Stop | null; id: AmbientId | null }
let engine: Engine | null = null;

function noise(ctx: AudioContext, kind: "white" | "pink" | "brown"): AudioBufferSourceNode {
  const len = ctx.sampleRate * 4;
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") d[i] = w * 0.5;
      else if (kind === "pink") { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18; }
      else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    }
    // Cross-fade the loop point so it never clicks.
    const k = Math.floor(ctx.sampleRate * 0.25);
    for (let i = 0; i < k; i++) { const t = i / k; d[i] = d[i] * t + d[len - k + i] * (1 - t); }
  }
  const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.loopEnd = len / ctx.sampleRate - 0.25; return s;
}

/** One short burst of white noise per audio context, reused by every fireplace crackle. */
const crackles = new WeakMap<AudioContext, AudioBuffer>();
function crackleBuffer(ctx: AudioContext): AudioBuffer {
  let buf = crackles.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.2), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
    crackles.set(ctx, buf);
  }
  return buf;
}

function lfo(ctx: AudioContext, hz: number, depth: number, into: AudioParam, stops: Stop[]) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = hz; g.gain.value = depth; o.connect(g).connect(into); o.start(); stops.push(() => o.stop());
}

function build(ctx: AudioContext, id: AmbientId, out: AudioNode): Stop {
  const stops: Stop[] = [];
  const src = (kind: "white" | "pink" | "brown") => { const n = noise(ctx, kind); n.start(); stops.push(() => n.stop()); return n; };
  const filt = (type: BiquadFilterType, f: number, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
  if (id === "rain") {
    const hp = filt("highpass", 900), lp = filt("lowpass", 7000), g = gain(0.7);
    src("white").connect(hp).connect(lp).connect(g).connect(out);
    const lo = filt("lowpass", 500), g2 = gain(0.5);
    src("pink").connect(lo).connect(g2).connect(out);
    lfo(ctx, 0.07, 0.08, g.gain, stops);
  } else if (id === "ocean") {
    const lp = filt("lowpass", 900), g = gain(0.55);
    src("pink").connect(lp).connect(g).connect(out);
    lfo(ctx, 0.09, 0.4, g.gain, stops); lfo(ctx, 0.09, 380, lp.frequency, stops);
  } else if (id === "wind") {
    const bp = filt("bandpass", 600, 0.9), g = gain(0.9);
    src("pink").connect(bp).connect(g).connect(out);
    lfo(ctx, 0.05, 260, bp.frequency, stops); lfo(ctx, 0.11, 0.25, g.gain, stops);
  } else if (id === "hum") {
    const lp = filt("lowpass", 360), g = gain(0.85);
    src("brown").connect(lp).connect(g).connect(out);
  } else {
    const lp = filt("lowpass", 420), g = gain(0.8);
    src("brown").connect(lp).connect(g).connect(out);
    let alive = true;
    const crackle = () => {
      if (!alive) return;
      const t = ctx.currentTime, n = ctx.createBufferSource(), hp = filt("highpass", 1800 + Math.random() * 3000), e = ctx.createGain();
      e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.12, t + 0.004); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.03 + Math.random() * 0.06);
      n.buffer = crackleBuffer(ctx);
      n.connect(hp).connect(e).connect(out); n.start(t, Math.random() * 0.08); n.stop(t + 0.12);
      window.setTimeout(crackle, 80 + Math.random() * (Math.random() < 0.25 ? 120 : 900));
    };
    crackle(); stops.push(() => { alive = false; });
  }
  return () => stops.forEach(s => { try { s(); } catch { /* already stopped */ } });
}

/** Starts a sound with a slow fade in. Starting another one fades the first away. */
export async function playAmbient(id: AmbientId, volume: number): Promise<void> {
  if (!engine) {
    const ctx = new AudioContext(), master = ctx.createGain();
    master.gain.value = 0; master.connect(ctx.destination);
    engine = { ctx, master, stop: null, id: null };
  }
  const e = engine;
  if (e.ctx.state === "suspended") await e.ctx.resume();
  if (e.id === id && e.stop) { setAmbientVolume(volume); return; }
  const voice = e.ctx.createGain(); voice.gain.value = 0; voice.connect(e.master);
  const stop = build(e.ctx, id, voice), now = e.ctx.currentTime;
  voice.gain.linearRampToValueAtTime(1, now + FADE);
  e.master.gain.cancelScheduledValues(now); e.master.gain.setTargetAtTime(volume * 0.9, now, 0.4);
  const prev = e.stop; e.id = id;
  e.stop = () => { voice.gain.setTargetAtTime(0, e.ctx.currentTime, FADE / 3); window.setTimeout(() => { stop(); voice.disconnect(); }, FADE * 1000 + 300); };
  prev?.();
}

export function setAmbientVolume(volume: number): void {
  if (engine) engine.master.gain.setTargetAtTime(volume * 0.9, engine.ctx.currentTime, 0.15);
}

/** Fades the sound out, then lets the audio device go. */
export function stopAmbient(): void {
  const e = engine;
  if (!e) return;
  e.stop?.(); e.stop = null; e.id = null;
  const ctx = e.ctx; engine = null;
  window.setTimeout(() => void ctx.close().catch(() => undefined), FADE * 1000 + 500);
}
