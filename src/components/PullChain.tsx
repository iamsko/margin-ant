import { useEffect, useRef, type JSX } from "react";
import "../styles/pull-chain.css";
import { LAMP_TOGGLE_EVENT } from "../lib/useDeskLamp";
import {
  CHAIN, REST_LENGTH, beginDrag, createChain, dragTo, endDrag, fobOf, nudge, snapToRest, step,
  type ChainState,
} from "../lib/pullChainModel";

/* The desk lamp's pull-chain switch: a nickel switch canister mounted through the window's top edge,
   with a ball chain and fob hanging from it. Pull the fob down until the switch clicks, let go, and the
   lamp toggles. Physics in ../lib/pullChainModel.ts; this file draws it and wires up input and sound.

   One canvas, pointer-events none, redrawn only while the chain moves. The only thing that takes
   pointer events is the invisible grip button, which follows the fob. */

const BOX_W = 196;     // canvas box, CSS px; right edge 70px from the window's right edge
const BOX_H = 128;
const AX = BOX_W / 2;  // the chain leaves the switch here: 168px from the window's right edge
const AY = 22;
const GRIP_W = 30;
const GRIP_H = 32;
const TUG_DOWN_MS = 120;
const TUG_HOLD_MS = 60;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/* ---------- Sound: a switch's two-part "tick-clack", synthesised (no audio files). ---------- */

interface Clicker { warm(): void; detent(): void; clack(): void; close(): void }

function makeClicker(): Clicker {
  let ctx: AudioContext | null = null;
  let out: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let idle = 0;

  // A running context renders silence on the audio thread forever; park it soon after each sound.
  const parkLater = () => {
    window.clearTimeout(idle);
    idle = window.setTimeout(() => {
      if (ctx?.state === "running") void ctx.suspend().catch(() => undefined);
    }, 600);
  };

  const ensure = (): AudioContext | null => {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try { ctx = new AC(); } catch { return null; }
      out = ctx.createGain();
      out.gain.value = 0.2;
      out.connect(ctx.destination);
      noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.08), ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    parkLater();
    return ctx;
  };

  // One transient: band-passed noise (the plastic/metal impact) plus a short ring of the switch body.
  const burst = (at: number, freq: number, q: number, gain: number, decay: number, ring: number) => {
    if (!ctx || !out || !noise) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = freq * (0.96 + Math.random() * 0.08); bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.0008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    src.connect(bp).connect(g).connect(out);
    src.start(at); src.stop(at + decay + 0.02);
    if (ring > 0) {
      const osc = ctx.createOscillator();
      osc.type = "triangle"; osc.frequency.value = ring;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0, at);
      og.gain.linearRampToValueAtTime(gain * 0.12, at + 0.001);
      og.gain.exponentialRampToValueAtTime(0.0001, at + decay * 0.8);
      osc.connect(og).connect(out);
      osc.start(at); osc.stop(at + decay);
    }
  };

  return {
    warm() { ensure(); },
    detent() {
      const c = ensure(); if (!c) return;
      burst(c.currentTime + 0.003, 4600, 1.6, 0.22, 0.01, 0);
    },
    clack() {
      const c = ensure(); if (!c) return;
      const t = c.currentTime + 0.004;
      burst(t, 3300, 1.2, 0.9, 0.016, 2750);        // tick: the cam snapping over
      burst(t + 0.04, 1500, 0.8, 0.75, 0.034, 1150); // clack: the chain stop hitting home
    },
    close() { window.clearTimeout(idle); void ctx?.close().catch(() => undefined); ctx = null; },
  };
}

/* ---------- Drawing ---------- */

// Nickel, lit from the top-left: dark rim, bright band, soft fall-off.
function metal(ctx: CanvasRenderingContext2D, x0: number, x1: number) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, "#4a4f56");
  g.addColorStop(0.1, "#8e949b");
  g.addColorStop(0.27, "#f3f5f7");
  g.addColorStop(0.38, "#d3d7db");
  g.addColorStop(0.62, "#8f949b");
  g.addColorStop(0.86, "#5b6067");
  g.addColorStop(1, "#3a3e44");
  return g;
}

function beadPath(path: Path2D, x: number, y: number, r: number) {
  path.moveTo(x + r, y);
  path.arc(x, y, r, 0, Math.PI * 2);
}

// Fob outline in its own frame: origin at the last bead, +y down the chain.
function fobShape(p: Path2D | CanvasRenderingContext2D) {
  p.moveTo(-1.1, 1.6);
  p.lineTo(1.1, 1.6);
  p.lineTo(1.2, 3.4);
  p.bezierCurveTo(2.9, 3.8, 3.25, 4.8, 3.25, 6.2);
  p.lineTo(3.05, 10.6);
  p.bezierCurveTo(2.9, 12.6, 1.5, 13.6, 0, 13.6);
  p.bezierCurveTo(-1.5, 13.6, -2.9, 12.6, -3.05, 10.6);
  p.lineTo(-3.25, 6.2);
  p.bezierCurveTo(-3.25, 4.8, -2.9, 3.8, -1.2, 3.4);
  p.closePath();
}

function canisterShape(p: Path2D | CanvasRenderingContext2D) {
  p.moveTo(AX - 9, 0);
  p.lineTo(AX + 9, 0);
  p.lineTo(AX + 9, 13.4);
  p.lineTo(AX + 7, 14.2);
  p.lineTo(AX + 5, 19.4);
  p.lineTo(AX + 2.6, 20);
  p.lineTo(AX + 2.6, 22.6);
  p.lineTo(AX - 2.6, 22.6);
  p.lineTo(AX - 2.6, 20);
  p.lineTo(AX - 5, 19.4);
  p.lineTo(AX - 7, 14.2);
  p.lineTo(AX - 9, 13.4);
  p.closePath();
}

interface Bead { x: number; y: number }

function beadsOf(s: ChainState): Bead[] {
  const out: Bead[] = [];
  // Beads still coming out of the switch's nozzle while the chain is drawn out.
  for (let y = s.py[0] - CHAIN.pitch; y > AY - 6; y -= CHAIN.pitch) out.push({ x: AX, y });
  out.reverse();
  for (let i = 0; i < CHAIN.beads; i++) out.push({ x: s.px[i], y: s.py[i] });
  return out;
}

function draw(ctx: CanvasRenderingContext2D, s: ChainState, dpr: number, on: boolean, dark: boolean) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, BOX_W, BOX_H);
  const beads = beadsOf(s);
  const r = CHAIN.beadR;
  const last = beads[beads.length - 1];
  const fob = fobOf(s);
  const ang = Math.atan2(fob.x - last.x, fob.y - last.y); // 0 = hanging straight down

  // 1. Soft drop shadow on the app behind (light from the top-left).
  const shadow = new Path2D();
  for (const b of beads) beadPath(shadow, b.x, b.y, r);
  canisterShape(shadow);
  const fobPath = new Path2D();
  fobShape(fobPath);
  ctx.save();
  ctx.filter = "blur(1.4px)";
  ctx.fillStyle = dark ? "rgba(0,0,0,.62)" : "rgba(40,28,16,.3)";
  ctx.translate(1.4, 2.4);
  ctx.fill(shadow);
  ctx.translate(last.x, last.y);
  ctx.rotate(-ang);
  ctx.fill(fobPath);
  ctx.restore();

  // 2. Chain: link wires, contact shadows, then the balls.
  ctx.lineCap = "round";
  ctx.strokeStyle = "#50555c";
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(beads[0].x, beads[0].y);
  for (let i = 1; i < beads.length; i++) ctx.lineTo(beads[i].x, beads[i].y);
  ctx.lineTo(last.x + Math.sin(ang) * 2, last.y + Math.cos(ang) * 2);
  ctx.stroke();
  for (const b of beads) {
    const ao = ctx.createRadialGradient(b.x + 0.3, b.y + 0.5, r * 0.6, b.x + 0.3, b.y + 0.5, r + 0.9);
    ao.addColorStop(0, "rgba(20,22,26,.45)");
    ao.addColorStop(1, "rgba(20,22,26,0)");
    ctx.fillStyle = ao;
    ctx.beginPath(); ctx.arc(b.x + 0.3, b.y + 0.5, r + 0.9, 0, Math.PI * 2); ctx.fill();
  }
  for (const b of beads) {
    const g = ctx.createRadialGradient(b.x - r * 0.42, b.y - r * 0.48, 0.05, b.x, b.y, r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.22, "#eef0f2");
    g.addColorStop(0.5, "#aeb3b9");
    g.addColorStop(0.82, "#62676e");
    g.addColorStop(1, "#383c42");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
  }

  // 3. The fob: a small nickel bullet on a coupler, hanging from the last bead.
  ctx.save();
  ctx.translate(last.x, last.y);
  ctx.rotate(-ang);
  ctx.fillStyle = metal(ctx, -3.25, 3.25);
  ctx.fill(fobPath);
  ctx.strokeStyle = "rgba(30,33,38,.55)";
  ctx.lineWidth = 0.5;
  ctx.stroke(fobPath);
  ctx.lineWidth = 0.55;
  for (const y of [6.3, 7.3]) { // two turned grooves
    ctx.strokeStyle = "rgba(35,38,44,.6)";
    ctx.beginPath(); ctx.moveTo(-3.2, y); ctx.lineTo(3.2, y); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.45)";
    ctx.beginPath(); ctx.moveTo(-3.2, y + 0.55); ctx.lineTo(3.2, y + 0.55); ctx.stroke();
  }
  const spec = ctx.createLinearGradient(0, 4, 0, 13);
  spec.addColorStop(0, "rgba(255,255,255,0)");
  spec.addColorStop(0.5, "rgba(255,255,255,.55)");
  spec.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spec;
  ctx.fillRect(-1.9, 4.4, 0.8, 8);
  ctx.restore();

  // 4. The switch canister, over the top of the chain where it enters.
  ctx.save();
  // Nozzle and tapered neck.
  ctx.fillStyle = metal(ctx, AX - 2.6, AX + 2.6);
  ctx.fillRect(AX - 2.6, 19.6, 5.2, 3);
  ctx.fillStyle = "#24272c";
  ctx.beginPath(); ctx.ellipse(AX, 22.6, 1.9, 0.6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = metal(ctx, AX - 7, AX + 7);
  ctx.beginPath();
  ctx.moveTo(AX - 7.4, 13.6); ctx.lineTo(AX + 7.4, 13.6); ctx.lineTo(AX + 5, 19.6);
  ctx.quadraticCurveTo(AX, 20.6, AX - 5, 19.6); ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(25,28,32,.35)"; ctx.lineWidth = 0.5; ctx.stroke();
  // Knurled collar.
  ctx.fillStyle = metal(ctx, AX - 9, AX + 9);
  ctx.beginPath(); ctx.roundRect(AX - 9, 4.6, 18, 9.4, [0, 0, 1.4, 1.4]); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.rect(AX - 9, 5.4, 18, 7.8); ctx.clip();
  ctx.lineWidth = 0.45;
  for (let k = -12; k < 30; k += 1.45) {
    ctx.strokeStyle = "rgba(18,20,24,.5)";
    ctx.beginPath(); ctx.moveTo(AX - 9 + k, 5.4); ctx.lineTo(AX - 9 + k - 8, 13.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(AX - 9 + k - 8, 5.4); ctx.lineTo(AX - 9 + k, 13.4); ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.fillRect(AX - 9, 4.6, 18, 0.6);  // top chamfer catching light
  ctx.fillStyle = "rgba(20,22,26,.45)"; ctx.fillRect(AX - 9, 13.2, 18, 0.7);    // bottom chamfer in shade
  // Clear cap at the mount, with the indicator inside.
  ctx.fillStyle = "rgba(226,232,238,.42)";
  ctx.fillRect(AX - 9, 0, 18, 4.6);
  if (on) {
    ctx.save();
    ctx.shadowColor = "rgba(255,170,60,.95)";
    ctx.shadowBlur = 5 * dpr;
    const glow = ctx.createRadialGradient(AX, 2.2, 0.2, AX, 2.2, 5.5);
    glow.addColorStop(0, "#fff1c9");
    glow.addColorStop(0.35, "#ffc061");
    glow.addColorStop(1, "rgba(255,140,30,.35)");
    ctx.fillStyle = glow;
    ctx.fillRect(AX - 5, 0.6, 10, 3.4);
    ctx.restore();
  } else {
    ctx.fillStyle = "rgba(92,84,74,.55)";
    ctx.fillRect(AX - 5, 0.6, 10, 3.4);
  }
  ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.fillRect(AX - 8, 0.4, 1, 3.8);   // gloss on the clear cap
  ctx.fillStyle = "rgba(255,255,255,.25)"; ctx.fillRect(AX + 6.4, 0.4, 0.6, 3.8);
  ctx.strokeStyle = "rgba(40,44,50,.35)"; ctx.lineWidth = 0.5;
  ctx.strokeRect(AX - 8.75, 0, 17.5, 4.6);
  ctx.restore();
}

/* ---------- Component ---------- */

export function PullChain(props: { on: boolean }): JSX.Element {
  const { on } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gripRef = useRef<HTMLButtonElement>(null);
  const onRef = useRef(on);
  const redrawRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    onRef.current = on;
    redrawRef.current();
  }, [on]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const grip = gripRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !grip || !ctx) return;

    // Tells pull-chain.css to keep the column under the chain clear of buttons.
    document.documentElement.classList.add("has-pull-chain");
    const s = createChain(AX, AY);
    const sound = makeClicker();
    // The chain always swings, even with Windows animation effects turned off: the swing is the switch
    // itself, not decoration, and it never moves anything else on screen.
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reduced = false;
    let dpr = 0;
    let raf = 0;
    let last = 0;
    let pointer = -1;
    let tug: { t0: number; fromX: number; fromY: number } | null = null;

    const isDark = () => document.documentElement.getAttribute("data-scheme") === "dark";

    const placeGrip = () => {
      const f = fobOf(s);
      grip.style.transform = `translate3d(${(f.x - GRIP_W / 2).toFixed(2)}px, ${(f.y - GRIP_H / 2).toFixed(2)}px, 0)`;
    };
    const render = () => { draw(ctx, s, dpr, onRef.current, isDark()); placeGrip(); };
    const resize = () => {
      const next = window.devicePixelRatio || 1;
      if (next === dpr) return;
      dpr = next;
      canvas.width = Math.round(BOX_W * dpr);
      canvas.height = Math.round(BOX_H * dpr);
      render();
    };

    const toggle = () => {
      window.dispatchEvent(new CustomEvent(LAMP_TOGGLE_EVENT));
      sound.clack();
    };

    const frame = (now: number) => {
      raf = 0;
      const dt = last ? (now - last) / 1000 : 1 / 60;
      last = now;
      if (tug) {
        const k = now - tug.t0;
        const p = easeOut(clamp(k / TUG_DOWN_MS, 0, 1));
        const downTo = AY + REST_LENGTH + CHAIN.travelMax + 4;
        dragTo(s, tug.fromX + (AX - tug.fromX) * p, tug.fromY + (downTo - tug.fromY) * p);
        if (k >= TUG_DOWN_MS + TUG_HOLD_MS) {
          tug = null;
          if (endDrag(s).toggle) toggle();
        }
      }
      const res = step(s, dt);
      if (res.engagedNow) sound.detent();
      render();
      if (!s.asleep || tug) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const wake = () => {
      if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
    };
    redrawRef.current = () => { if (!raf) render(); };

    const local = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0 || tug || s.dragging) return;
      e.preventDefault();
      sound.warm();
      pointer = e.pointerId;
      try { grip.setPointerCapture(e.pointerId); } catch { /* capture is a nicety */ }
      const p = local(e);
      beginDrag(s, p.x, p.y);
      wrap.setAttribute("data-dragging", "");
      wake();
    };
    const move = (e: PointerEvent) => {
      if (!s.dragging || e.pointerId !== pointer || tug) return;
      const p = local(e);
      dragTo(s, p.x, p.y);
      wake();
    };
    const finish = (e: PointerEvent, cancelled: boolean) => {
      if (!s.dragging || e.pointerId !== pointer || tug) return;
      pointer = -1;
      wrap.removeAttribute("data-dragging");
      const { toggle: fire } = endDrag(s);
      if (fire && !cancelled) toggle();
      if (reduced) { snapToRest(s); render(); }
      else wake();
    };
    const up = (e: PointerEvent) => finish(e, false);
    const cancel = (e: PointerEvent) => finish(e, true);
    const lost = (e: PointerEvent) => finish(e, false);
    const enter = (e: PointerEvent) => {
      if (s.dragging || tug || reduced || e.buttons) return;
      const r = grip.getBoundingClientRect();
      const from = e.clientX < r.left + r.width / 2 ? 1 : -1; // brushed from the left pushes it right
      nudge(s, from * 16);
      wake();
    };
    // Keyboard (Enter/Space) and assistive tech activate with detail 0; a mouse click is the pull itself.
    const click = (e: MouseEvent) => {
      if (e.detail !== 0 || s.dragging || tug) return;
      sound.warm();
      if (reduced) { toggle(); return; }
      const f = fobOf(s);
      beginDrag(s, f.x, f.y);
      tug = { t0: performance.now(), fromX: f.x, fromY: f.y };
      wake();
    };
    const motionChanged = () => {
      if (reduced && !s.dragging && !tug) { snapToRest(s); render(); }
    };

    grip.addEventListener("pointerdown", down);
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", cancel);
    grip.addEventListener("lostpointercapture", lost);
    grip.addEventListener("pointerenter", enter);
    grip.addEventListener("click", click);
    window.addEventListener("resize", resize);
    motion.addEventListener("change", motionChanged);
    const themeWatch = new MutationObserver(() => redrawRef.current());
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme", "data-theme"] });
    resize();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      redrawRef.current = () => undefined;
      grip.removeEventListener("pointerdown", down);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", cancel);
      grip.removeEventListener("lostpointercapture", lost);
      grip.removeEventListener("pointerenter", enter);
      grip.removeEventListener("click", click);
      window.removeEventListener("resize", resize);
      motion.removeEventListener("change", motionChanged);
      themeWatch.disconnect();
      sound.close();
      document.documentElement.classList.remove("has-pull-chain");
    };
  }, []);

  return (
    <div className="pull-chain" ref={wrapRef} data-on={on ? "" : undefined}>
      <canvas className="pull-chain__canvas" ref={canvasRef} aria-hidden="true" />
      <button
        type="button"
        ref={gripRef}
        className="pull-chain__grip"
        aria-label="Desk lamp switch"
        aria-pressed={on}
        title="Pull to turn the lamp on/off (Ctrl+Shift+L)"
      />
    </div>
  );
}
