// The Calendar room's background: a calm sky that follows the weather and the time of day.
// Soft gradients and blurred light only; rain, snow and stars are drawn smoothly on a canvas.
import { useEffect, useRef, useState } from "react";
import type { TimeOfDay, WeatherKind } from "./weather";

type Sky = { kind: WeatherKind; time: TimeOfDay };

/** Three colours, top to bottom, for each time of day in clear weather. */
const CLEAR: Record<TimeOfDay, [string, string, string]> = {
  dawn: ["#2f3459", "#9a6670", "#2a2638"],
  day: ["#2c5a83", "#4f81a8", "#1f3448"],
  dusk: ["#272a4d", "#97564e", "#1d1a28"],
  night: ["#0c1322", "#18233a", "#090d16"],
};
/** Weather that dims the sky, by time of day. */
const OVERCAST: Partial<Record<WeatherKind, Record<TimeOfDay, [string, string, string]>>> = {
  cloudy: { dawn: ["#3a3c4c", "#6f6168", "#24242c"], day: ["#46525e", "#66727e", "#2b3239"], dusk: ["#33344a", "#6a5052", "#1f1e27"], night: ["#14181f", "#20252e", "#0c0e13"] },
  fog: { dawn: ["#4a4c58", "#7a7276", "#2e2e35"], day: ["#5c656d", "#7d868d", "#363c42"], dusk: ["#41424f", "#6f6264", "#26252d"], night: ["#1a1d22", "#272b31", "#101215"] },
  drizzle: { dawn: ["#353846", "#5d5560", "#212129"], day: ["#3d4954", "#5a6672", "#252c33"], dusk: ["#2e2f42", "#594548", "#1b1a23"], night: ["#11151c", "#1c2129", "#0a0c10"] },
  rain: { dawn: ["#2e313e", "#4f4a55", "#1c1c23"], day: ["#34404a", "#4c5863", "#20262c"], dusk: ["#292a3b", "#4a3c40", "#18171f"], night: ["#0f1219", "#191d25", "#08090d"] },
  storm: { dawn: ["#23252f", "#3b3840", "#15151a"], day: ["#262d35", "#38414b", "#16191e"], dusk: ["#1f202c", "#3a2f33", "#121117"], night: ["#0a0c11", "#13161c", "#060709"] },
  snow: { dawn: ["#4b4f62", "#7f7680", "#2e2e38"], day: ["#5d6b78", "#7f8c98", "#38424c"], dusk: ["#3f4157", "#76626a", "#25242f"], night: ["#192030", "#26304a", "#0e121c"] },
};
function colours({ kind, time }: Sky) { return OVERCAST[kind]?.[time] ?? CLEAR[time]; }

const CLOUDS: Partial<Record<WeatherKind, number>> = { partly: 3, cloudy: 6, fog: 0, drizzle: 6, rain: 7, storm: 7, snow: 5 };

/** Rain, snow and stars, drawn each frame at the screen's own resolution so they stay crisp. */
function useParticles(canvas: React.RefObject<HTMLCanvasElement | null>, sky: Sky) {
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, dpr = 1, frame = 0;
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = el.clientWidth; h = el.clientHeight;
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    // Changing the canvas size wipes it, so a still sky is drawn again after each resize.
    const ro = new ResizeObserver(() => { resize(); if (still) { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); } });

    const rain = sky.kind === "rain" || sky.kind === "storm" || sky.kind === "drizzle";
    const snow = sky.kind === "snow";
    const stars = sky.time === "night" && (sky.kind === "clear" || sky.kind === "partly");
    const count = rain ? (sky.kind === "drizzle" ? 70 : sky.kind === "storm" ? 220 : 150) : snow ? 120 : stars ? 160 : 0;
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    type P = { x: number; y: number; s: number; v: number; a: number; p: number };
    const ps: P[] = Array.from({ length: count }, () => ({
      x: Math.random(), y: Math.random(), s: rain ? rnd(12, 26) : snow ? rnd(0.8, 2.6) : rnd(0.35, 1.15),
      v: rain ? rnd(0.55, 1) : snow ? rnd(0.25, 0.7) : 0, a: rain ? rnd(0.12, 0.3) : snow ? rnd(0.45, 0.9) : rnd(0.3, 0.9), p: rnd(0, Math.PI * 2),
    }));
    // A soft round sprite for snowflakes.
    const flake = document.createElement("canvas");
    flake.width = flake.height = 32;
    const f = flake.getContext("2d")!;
    const g = f.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.45, "rgba(255,255,255,.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
    f.fillStyle = g; f.fillRect(0, 0, 32, 32);

    let last = performance.now(), t = 0;
    const slant = sky.kind === "storm" ? 0.32 : 0.18;
    const draw = (now: number) => {
      const dt = Math.min(50, now - last) / 16.7; last = now; t += dt;
      ctx.clearRect(0, 0, w, h);
      if (rain) {
        ctx.lineCap = "round";
        ctx.lineWidth = sky.kind === "drizzle" ? 0.8 : 1;
        for (const q of ps) {
          if (!still) { q.y += q.v * dt * (sky.kind === "drizzle" ? 0.012 : 0.022); q.x += q.v * dt * 0.022 * slant; }
          if (q.y > 1.05) { q.y = -0.05; q.x = Math.random() * 1.2 - 0.1; }
          const x = q.x * w, y = q.y * h, len = q.s * (sky.kind === "drizzle" ? 0.55 : 1);
          ctx.strokeStyle = `rgba(214,226,240,${q.a})`;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * slant, y - len); ctx.stroke();
        }
      } else if (snow) {
        for (const q of ps) {
          if (!still) { q.y += q.v * dt * 0.0016; q.x += Math.sin(t * 0.012 + q.p) * 0.00035 * dt; }
          if (q.y > 1.03) { q.y = -0.03; q.x = Math.random(); }
          const r = q.s * 2.2;
          ctx.globalAlpha = q.a;
          ctx.drawImage(flake, q.x * w - r, q.y * h - r, r * 2, r * 2);
        }
        ctx.globalAlpha = 1;
      } else if (stars) {
        for (const q of ps) {
          const a = still ? q.a : q.a * (0.65 + 0.35 * Math.sin(t * 0.03 + q.p));
          ctx.fillStyle = `rgba(255,255,255,${a})`;
          ctx.beginPath(); ctx.arc(q.x * w, q.y * h * 0.75, q.s, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (!still && count) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    ro.observe(el);
    const visibility = () => { cancelAnimationFrame(frame); if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(draw); } };
    document.addEventListener("visibilitychange", visibility);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); document.removeEventListener("visibilitychange", visibility); };
  }, [canvas, sky.kind, sky.time]);
}

/**
 * `calm` (the default) keeps the room plain black like Focus: only a faint colour for the
 * weather and time of day, with no stars, rain, snow, clouds, sun or moon.
 */
export function WeatherSky({ kind, time, calm = true }: Sky & { calm?: boolean }) {
  const sky = { kind, time };
  const id = `${kind}-${time}`;
  // Keep the previous sky underneath while the new one fades in.
  const [layers, setLayers] = useState<{ id: string; sky: Sky }[]>([{ id, sky }]);
  useEffect(() => {
    setLayers(cur => cur[cur.length - 1]?.id === id ? cur : [...cur.slice(-1), { id, sky: { kind, time } }]);
    const t = window.setTimeout(() => setLayers(cur => cur.slice(-1)), 2200);
    return () => window.clearTimeout(t);
  }, [id, kind, time]);
  const canvas = useRef<HTMLCanvasElement>(null);
  useParticles(canvas, calm ? { kind: "clear", time: "day" } : sky);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (calm || kind !== "storm" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let t = 0;
    const strike = () => { setFlash(f => f + 1); t = window.setTimeout(strike, 7000 + Math.random() * 11000); };
    t = window.setTimeout(strike, 3000);
    return () => window.clearTimeout(t);
  }, [kind, calm]);

  return (
    <div className="cal-sky" aria-hidden="true" data-kind={kind} data-time={time}>
      {layers.map(({ id: key, sky: s }) => {
        const [top, mid, bottom] = colours(s);
        const clouds = calm ? 0 : CLOUDS[s.kind] ?? 0;
        const sun = !calm && (s.kind === "clear" || s.kind === "partly") && s.time !== "night";
        const moon = !calm && (s.kind === "clear" || s.kind === "partly") && s.time === "night";
        return (
          <div key={key} className="cal-sky-layer" style={{ background: `linear-gradient(172deg, ${top} 0%, ${mid} 52%, ${bottom} 100%)` }}>
            {sun && <span className="cal-sky-sun" data-time={s.time} />}
            {moon && <span className="cal-sky-moon" />}
            {Array.from({ length: clouds }, (_, i) => <span key={i} className="cal-sky-cloud" data-dark={s.kind === "rain" || s.kind === "storm" || undefined}
              style={{ ["--i" as string]: i, ["--n" as string]: clouds }} />)}
            {!calm && s.kind === "fog" && <><span className="cal-sky-fog" /><span className="cal-sky-fog" data-second /></>}
          </div>
        );
      })}
      {!calm && <canvas ref={canvas} className="cal-sky-canvas" />}
      {flash > 0 && <span key={flash} className="cal-sky-flash" />}
      <span className="cal-sky-shade" />
    </div>
  );
}
