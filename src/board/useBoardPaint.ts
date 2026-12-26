// Paints the board's drawings. The sheet is a picture a little bigger than the screen: while the page moves or zooms,
// that picture is only slid and scaled, which the graphics card does for free, and it is drawn sharp again when the page rests.
// While things are dragged they are lifted onto a sheet of their own, so nothing else has to be drawn again.
import { useCallback, useMemo, useRef } from "react";
import { boundsOf, moveItem, type Item } from "./model";
import { itemMarks, paintMarks } from "./marks";
import type { View } from "./useBoardView";

export interface Scene { items: Item[]; view: View; area: { w: number; h: number }; dark: boolean; paper: string; /** the page is on the move right now */ moving: boolean }
/** Things being dragged, and how far they have come. Arrows tied to them are redrawn as they go. */
export interface Lift { ids: Set<string>; dx: number; dy: number }
interface Sheet { items: Item[]; view: View; dark: boolean; paper: string; w: number; h: number; dpr: number; lift: Set<string> | null; at: number }

const MARGIN = 320, AGAIN = 280;
const sharpness = () => Math.min(2, window.devicePixelRatio || 1);

function fitCanvas(c: HTMLCanvasElement, w: number, h: number, dpr: number) {
  const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; c.style.width = `${w}px`; c.style.height = `${h}px`; }
}

export function useBoardPaint() {
  const base = useRef<HTMLCanvasElement>(null), lifted = useRef<HTMLCanvasElement>(null), live = useRef<HTMLCanvasElement>(null);
  const sheets = useRef<{ base: Sheet | null; lifted: Sheet | null }>({ base: null, lifted: null });
  const index = useRef<{ items: Item[]; byId: Map<string, Item> } | null>(null);
  const liveOn = useRef(false);
  const byIdOf = (items: Item[]) => {
    if (index.current?.items !== items) index.current = { items, byId: new Map(items.map(i => [i.id, i])) };
    return index.current.byId;
  };
  const isTied = (it: Item, ids: Set<string>) => it.t === "link" && (ids.has(it.id) || (!!it.a.id && ids.has(it.a.id)) || (!!it.b.id && ids.has(it.b.id)));

  /** Draws the items a sheet should hold, as seen from a view. */
  const drawSheet = (which: "base" | "lifted", c: HTMLCanvasElement, s: Scene, lift: Set<string> | null) => {
    const g = c.getContext("2d");
    if (!g) return;
    const { items, view, area, dark, paper } = s, dpr = sharpness(), was = sheets.current[which], byId = byIdOf(items);
    const same = !!was && was.lift === lift && was.dark === dark && was.paper === paper && was.w === area.w && was.h === area.h && was.dpr === dpr && was.view.x === view.x && was.view.y === view.y && was.view.z === view.z;
    // A new stroke goes on top of what is there, so the rest need not be drawn again.
    const added = same && items.length === was.items.length + 1 && items[items.length - 1].t === "stroke" && was.items.every((i, n) => i === items[n]);
    fitCanvas(c, area.w + MARGIN * 2, area.h + MARGIN * 2, dpr);
    if (!added) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); }
    g.setTransform(dpr * view.z, 0, 0, dpr * view.z, dpr * (view.x + MARGIN), dpr * (view.y + MARGIN));
    const x0 = (-view.x - MARGIN) / view.z, y0 = (-view.y - MARGIN) / view.z, x1 = x0 + (area.w + MARGIN * 2) / view.z, y1 = y0 + (area.h + MARGIN * 2) / view.z;
    for (const it of added ? items.slice(-1) : items) {
      if (it.t === "text" || it.t === "sticky") continue;
      if (lift && (isTied(it, lift) || lift.has(it.id) !== (which === "lifted"))) continue;
      if (it.t !== "link") {
        const b = boundsOf(it), pad = it.t === "shape" ? it.size * (it.k ?? 1) : 0;
        if (b.x - pad > x1 || b.y - pad > y1 || b.x + b.w + pad < x0 || b.y + b.h + pad < y0) continue;
      }
      paintMarks(g, itemMarks(it, dark, byId), paper, dark);
    }
    sheets.current[which] = { items, view, dark, paper, w: area.w, h: area.h, dpr, lift, at: performance.now() };
  };

  /** Puts a sheet where the view wants it, drawing it first only if it has to be. */
  const show = (which: "base" | "lifted", c: HTMLCanvasElement, s: Scene, lift: Set<string> | null, dx: number, dy: number) => {
    const v = s.view, was = sheets.current[which];
    const place = (d: View) => { const k = v.z / d.z; c.style.transform = `translate(${v.x + dx * v.z - (MARGIN + d.x) * k}px, ${v.y + dy * v.z - (MARGIN + d.y) * k}px) scale(${k})`; };
    const stale = !was || was.items !== s.items || was.lift !== lift || was.dark !== s.dark || was.paper !== s.paper || was.w !== s.area.w || was.h !== s.area.h || was.dpr !== sharpness();
    let redraw = stale;
    if (!stale) {
      const d = was.view, k = v.z / d.z, ox = v.x + dx * v.z - (MARGIN + d.x) * k, oy = v.y + dy * v.z - (MARGIN + d.y) * k;
      const covers = ox <= 0 && oy <= 0 && ox + (s.area.w + MARGIN * 2) * k >= s.area.w && oy + (s.area.h + MARGIN * 2) * k >= s.area.h;
      if (s.moving || lift) redraw = (!covers || k > 2.5) && performance.now() - was.at > AGAIN;
      else redraw = d.x !== v.x || d.y !== v.y || d.z !== v.z;
    }
    // What has been dragged is drawn as if the page had moved the other way, so the sheet reaches far enough.
    const from = { z: v.z, x: v.x + dx * v.z, y: v.y + dy * v.z };
    if (redraw) drawSheet(which, c, { ...s, view: from }, lift);
    place(sheets.current[which]!.view);
  };

  const paint = useCallback((s: Scene, lift: Lift | null) => {
    if (!base.current || !lifted.current || !s.area.w) return;
    show("base", base.current, s, lift?.ids ?? null, 0, 0);
    lifted.current.hidden = !lift;
    if (lift) show("lifted", lifted.current, s, lift.ids, lift.dx, lift.dy);
    else sheets.current.lifted = null;
  }, []);

  /** Draws what is being made right now, and the arrows that follow what is dragged; or clears them away. */
  const paintLive = useCallback((draft: Item | null, lift: Lift | null, s: Scene) => {
    const c = live.current, g = c?.getContext("2d");
    if (!c || !g) return;
    const ties = lift ? s.items.filter(i => isTied(i, lift.ids)) : [];
    if (!draft && !ties.length && !liveOn.current) return;
    const dpr = sharpness(), v = s.view;
    fitCanvas(c, s.area.w, s.area.h, dpr);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    liveOn.current = !!draft || ties.length > 0;
    if (!liveOn.current) return;
    c.style.mixBlendMode = draft?.t === "stroke" && draft.pen === "highlighter" && !s.dark ? "multiply" : "";
    g.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
    let byId = byIdOf(s.items);
    if (draft) paintMarks(g, itemMarks(draft, s.dark, byId), s.paper, s.dark);
    if (lift && ties.length) {
      const moved = new Map(byId);
      for (const t of ties) if (t.t === "link") for (const id of [t.a.id, t.b.id]) { const it = id && lift.ids.has(id) ? byId.get(id) : undefined; if (it) moved.set(it.id, moveItem(it, lift.dx, lift.dy)); }
      byId = moved;
      for (const t of ties) paintMarks(g, itemMarks(lift.ids.has(t.id) ? moveItem(t, lift.dx, lift.dy) : { ...t }, s.dark, byId), s.paper, s.dark);
    }
  }, []);

  return useMemo(() => ({ base, lifted, live, paint, paintLive }), [paint, paintLive]);
}
