// The Skill Tree's drawing rules: one plate in the middle for the skill, steps on plates to its left and
// right, branches running between them. Pure geometry, so it can be tested without a window.
export type Point = { x: number; y: number };
export const CENTRE = { w: 252, h: 124, notch: 14 };
export const HEAD = { w: 208, h: 64, notch: 11 };
export const STEP = { w: 184, h: 50, notch: 9 };
/** From one row of plates to the next, and from one column to the next. */
export const ROW = 74;
export const COLUMN = 264;
/** Nothing sits closer to the middle than this, sideways. */
export const CLEAR = 290;
const GRID = 10;

export const sideOf = (p: Point): 1 | -1 => p.x < 0 ? -1 : 1;
/** The nearest place on the grid, off the centre plate. */
export function snap(p: Point): Point {
  const q = slide(p), up = (v: number) => Math.round(v / GRID) * GRID || 0;
  const r = { x: up(q.x), y: up(q.y) }, s = slide(r);
  return { x: s.x === r.x ? r.x : Math.ceil(Math.abs(s.x) / GRID) * GRID * sideOf(s), y: s.y === r.y ? r.y : Math.ceil(Math.abs(s.y) / GRID) * GRID * (s.y < 0 ? -1 : 1) };
}
/** Where a plate may be while it is dragged: anywhere but on the centre plate, which it slides round. */
export function slide(p: Point): Point {
  const w = CENTRE.w / 2 + HEAD.w / 2 + 14, h = CENTRE.h / 2 + HEAD.h / 2 + 14;
  if (Math.abs(p.x) >= w || Math.abs(p.y) >= h) return p;
  return w - Math.abs(p.x) < h - Math.abs(p.y) ? { x: w * sideOf(p), y: p.y } : { x: p.x, y: p.y < 0 ? -h : h };
}
/** Moves a plate along with the one it follows, turning over when that one crosses to the other side. */
export function follow(from: Point, to: Point, p: Point): Point {
  const dx = p.x - from.x;
  return { x: to.x + (sideOf(from) === sideOf(to) ? dx : -dx), y: p.y + to.y - from.y };
}
/**
 * A branch from one plate to the next: it leaves level, bends once and arrives level. Sampled along its
 * length. `a` null grows from the centre, fanning a little up and down its edge.
 */
export function bough(a: Point | null, aw: number, b: Point, bw: number): Point[] {
  const from = a ?? { x: 0, y: 0 }, way = b.x < from.x ? -1 : 1;
  const gap = (b.x - from.x) * way - aw / 2 - bw / 2;
  const x0 = from.x + way * (aw / 2 - 8), y0 = a ? a.y : Math.max(-30, Math.min(30, b.y * .16));
  const x1 = b.x - way * (bw / 2 - 8), y1 = b.y;
  // Plates nearly above one another bulge outwards so the branch is still seen.
  const pull = gap > 24 ? Math.max(40, (x1 - x0) * way * .55) : 130;
  const n = Math.max(10, Math.min(34, Math.round((Math.abs(x1 - x0) + Math.abs(y1 - y0)) / 11)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t, c0 = x0 + way * pull, c1 = x1 - way * pull;
    return { x: u * u * u * x0 + 3 * u * u * t * c0 + 3 * u * t * t * c1 + t * t * t * x1, y: u * u * u * y0 + 3 * u * u * t * y0 + 3 * u * t * t * y1 + t * t * t * y1 };
  });
}
export const pathOf = (points: readonly Point[]) => points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
/** How thick a branch is, from how much grows on it. */
export const girth = (grows: number) => Math.min(7.5, 2.1 + Math.sqrt(Math.max(1, grows)) * 1.15);

/** A title in at most this many lines. */
export function wrapTitle(title: string, width: number, rows: number): string[] {
  const out = [""];
  for (const w of title.split(/\s+/).filter(Boolean)) {
    const i = out.length - 1;
    if (!out[i]) out[i] = w;
    else if ((out[i] + " " + w).length <= width) out[i] += " " + w;
    else out.push(w);
  }
  const cut = (t: string) => t.length > width + 1 ? t.slice(0, width).trimEnd() + "…" : t;
  if (out.length > rows) return [...out.slice(0, rows - 1).map(cut), cut(out.slice(rows - 1).join(" "))];
  return out.map(cut);
}
