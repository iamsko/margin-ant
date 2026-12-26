// Where you are on the board: moving and zooming. The view lives outside React while it changes, so a zoom or a
// drag of the page costs one repaint a frame and nothing else. React hears of it once the page comes to rest.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_Z, MIN_Z, clamp, zoomAt, type Board } from "./model";

export type View = Board["view"];
const REST = 140, EASE = 42, GLIDE = 240;

export interface BoardView {
  /** The view right now. */
  now: { current: View };
  /** The view when the page last came to rest, for things drawn by React. */
  rest: View;
  set: (v: View) => void;
  /** Zooms about a screen point, easing into it. */
  zoom: (sx: number, sy: number, factor: number) => void;
  /** Moves smoothly to another view, keeping the way there in sight. */
  glide: (to: View, w: number, h: number) => void;
  stop: () => void;
}

/** `paint` puts the view on the screen; `moving` is told when the page starts and stops moving. */
export function useBoardView(paint: () => void, moving: (on: boolean) => void): BoardView {
  const [rest, setRest] = useState<View>({ x: 0, y: 0, z: 1 });
  const now = useRef<View>(rest);
  const calls = useRef({ paint, moving });
  calls.current = { paint, moving };
  const frame = useRef(0), timer = useRef(0), last = useRef(0), on = useRef(false);
  const aim = useRef<{ z: number; sx: number; sy: number } | null>(null);
  const trip = useRef<{ from: View; to: View; w: number; h: number; t0: number } | null>(null);

  const tick = useCallback((t: number) => {
    frame.current = 0;
    const dt = Math.min(50, last.current ? t - last.current : 16);
    last.current = t;
    if (aim.current) {
      const a = aim.current, left = Math.log(a.z / now.current.z);
      const done = Math.abs(left) < 0.002;
      now.current = zoomAt(now.current, a.sx, a.sy, done ? a.z / now.current.z : Math.exp(left * (1 - Math.exp(-dt / EASE))));
      if (done) aim.current = null;
    } else if (trip.current) {
      const p = trip.current, f = clamp((t - p.t0) / GLIDE, 0, 1), e = 1 - (1 - f) ** 3;
      // The centre of the screen travels in a straight line on the board, while the zoom changes evenly.
      const z = Math.exp(Math.log(p.from.z) * (1 - e) + Math.log(p.to.z) * e);
      const cx = (v: View) => (p.w / 2 - v.x) / v.z, cy = (v: View) => (p.h / 2 - v.y) / v.z;
      now.current = f >= 1 ? p.to : { z, x: p.w / 2 - (cx(p.from) * (1 - e) + cx(p.to) * e) * z, y: p.h / 2 - (cy(p.from) * (1 - e) + cy(p.to) * e) * z };
      if (f >= 1) trip.current = null;
    }
    calls.current.paint();
    if (aim.current || trip.current) frame.current = requestAnimationFrame(tick);
    else last.current = 0;
  }, []);

  const wake = useCallback(() => {
    if (!on.current) { on.current = true; calls.current.moving(true); }
    if (!frame.current) frame.current = requestAnimationFrame(tick);
    window.clearTimeout(timer.current);
    const settle = () => {
      if (aim.current || trip.current || frame.current) { timer.current = window.setTimeout(settle, REST); return; }
      on.current = false; calls.current.moving(false); calls.current.paint(); setRest(now.current);
    };
    timer.current = window.setTimeout(settle, REST);
  }, [tick]);

  useEffect(() => () => { cancelAnimationFrame(frame.current); window.clearTimeout(timer.current); }, []);

  const set = useCallback((v: View) => { aim.current = null; trip.current = null; now.current = v; wake(); }, [wake]);
  const zoom = useCallback((sx: number, sy: number, factor: number) => {
    trip.current = null;
    aim.current = { z: clamp((aim.current?.z ?? now.current.z) * factor, MIN_Z, MAX_Z), sx, sy };
    wake();
  }, [wake]);
  const glide = useCallback((to: View, w: number, h: number) => {
    aim.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { set(to); return; }
    trip.current = { from: now.current, to, w, h, t0: performance.now() };
    wake();
  }, [set, wake]);
  const stop = useCallback(() => { aim.current = null; trip.current = null; }, []);
  return useMemo(() => ({ now, rest, set, zoom, glide, stop }), [rest, set, zoom, glide, stop]);
}
