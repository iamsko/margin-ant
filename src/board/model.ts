// The whiteboard's data and the geometry that works on it. No React here, so it can be tested alone.

/** pen, pencil, marker and highlighter are the four on offer; brush and stars are older boards' strokes, still drawn. */
export type Pen = "pen" | "pencil" | "marker" | "highlighter" | "brush" | "stars";
export const PEN_LIST: Pen[] = ["pen", "pencil", "marker", "highlighter"];
export type TextFont = "sans" | "serif" | "mono" | "hand" | "ink";

/** How one letter of "ink" text is nudged: a turn in degrees, a lift in em, and a scale. The same seed always gives the same hand. */
export function inkJitter(seed: string, i: number): { rot: number; dy: number; sc: number } {
  let h = 2166136261;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  h = Math.imul(h ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  const a = (h & 1023) / 1023, b = ((h >>> 10) & 1023) / 1023, c = ((h >>> 20) & 1023) / 1023;
  return { rot: (a - 0.5) * 6, dy: (b - 0.5) * 0.12, sc: 0.95 + c * 0.1 };
}
export type TextAlign = "left" | "center" | "right";
export type ShapeKind = "rect" | "pill" | "ellipse" | "diamond" | "triangle" | "hexagon" | "star" | "bubble" | "arrow";
/** How a shape is painted: a line only, a light wash of its colour inside, or filled solid. */
export type Paint = "outline" | "tint" | "solid";
/** The page a board is drawn on. */
export type Paper = "grid" | "plain" | "white" | "black" | "dots" | "lines" | "blueprint" | "chalk" | "kraft";
export const PAPER_LIST: Paper[] = ["plain", "white", "black", "dots", "grid", "lines", "kraft", "blueprint", "chalk"];
export const cleanPaper = (value: unknown): Paper =>
  typeof value === "string" && (PAPER_LIST as string[]).includes(value) ? (value as Paper) : "grid";
/** A point on a board: x, y, and how wide the pen was there, from 0 to 1 (1 when not known). */
export type Pt = [number, number, number?];

export interface Stroke { id: string; t: "stroke"; pen: Pen; color: string; size: number; pts: Pt[]; /** how much to scale its width by, for writing done zoomed in or out */ k?: number }
export interface Shape { id: string; t: "shape"; kind: ShapeKind; color: string; size: number; x: number; y: number; w: number; h: number; /** older boards: true meant a tint */ fill?: boolean; paint?: Paint; dash?: "solid" | "dashed" | "dotted"; /** scales the line width */ k?: number }
/** How a shape is painted, for new and older shapes alike. */
export const paintOf = (s: Shape): Paint => s.paint ?? (s.fill ? "tint" : "outline");
export interface Label { id: string; t: "text"; color: string; x: number; y: number; w: number; text: string; size: number; bold?: boolean; italic?: boolean; font?: TextFont; align?: TextAlign; /** measured height */ h?: number; /** width set by hand, otherwise it follows the words */ fixed?: boolean; /** scales the width it may grow to */ k?: number }
export interface Sticky { id: string; t: "sticky"; color: string; x: number; y: number; w: number; h: number; text: string; size?: number; bold?: boolean; italic?: boolean; font?: TextFont; align?: TextAlign; /** scales its margins */ k?: number }

/** The sizes text steps through with the bigger and smaller buttons. */
export const TEXT_STEPS = [14, 16, 20, 26, 34, 46, 64, 90];
/** The next text size up or down. Past the set sizes, for text written zoomed in or out, it goes by a quarter. */
export function stepSize(size: number, dir: 1 | -1): number {
  const first = TEXT_STEPS[0], last = TEXT_STEPS[TEXT_STEPS.length - 1];
  if (dir > 0) return size < first * 0.8 || size >= last ? size * 1.25 : TEXT_STEPS.find(s => s > size)!;
  return size <= first || size > last * 1.25 ? size / 1.25 : [...TEXT_STEPS].reverse().find(s => s < size)!;
}
/** An arrow: a line that joins two places. An end can be tied to a note, text or shape, and then follows it. */
export type Head = "none" | "arrow" | "open" | "dot" | "bar";
export type Route = "straight" | "curve" | "elbow";
export type Dash = "solid" | "dashed" | "dotted";
export type Side = "t" | "r" | "b" | "l";
export interface Anchor { x: number; y: number; /** the item this end is tied to */ id?: string; /** the side it is tied to; without one, the line meets the item where it is nearest */ side?: Side }
export interface Link { id: string; t: "link"; color: string; /** line width in pixels */ size: number; a: Anchor; b: Anchor; route: Route; /** how far the line bends: -3 to 3 for a curve, -1 to 1 for an elbow */ bend: number; head: Head; tail: Head; dash: Dash; label?: string }
export type Item = Stroke | Shape | Label | Sticky | Link;

export interface Board { id: string; title: string; items: Item[]; view: { x: number; y: number; z: number }; updated: number; /** the page; grid when not chosen */ paper?: Paper }
export interface BoardMeta { id: string; title: string; updated: number }

/** The first colour is "ink": it shows as near-black on a light page and near-white on a dark one. */
export const INK = "#1f2328";
export const COLORS = [INK, "#5b6472", "#d63a2f", "#d98e04", "#2e7d4f", "#2f5fd0", "#6d4bd1"];
export const MIN_Z = 0.08;
export const MAX_Z = 6;

/** How wide each pen draws, from the one thickness slider. */
export const penWidth = (pen: Pen, size: number) =>
  pen === "pen" ? 1.2 + size * 0.9 : pen === "pencil" ? 0.8 + size * 0.35 : pen === "marker" ? 2 + size * 1.3 : pen === "highlighter" ? 8 + size * 2.2 : pen === "brush" ? size * 1.5 : size * 2.2;
export const shapeWidth = (size: number) => Math.max(1.6, size * 0.55);
/** What new ink and words are scaled by, so they come out the same size on screen at any zoom. Near 100% nothing is scaled. */
export const inkScale = (z: number) => (z >= 0.8 && z <= 1.25 ? 1 : Math.round(1000 / z) / 1000);
/** How wide a stroke is on the board. */
export const scaledWidth = (s: Stroke) => penWidth(s.pen, s.size) * (s.k ?? 1);
export const DEFAULT_SIZES: Record<Pen, number> = { pen: 4, pencil: 4, marker: 6, highlighter: 6, brush: 8, stars: 8 };
export const textSize = (size: number) => 14 + size * 1.4;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export function newBoard(title = "Untitled board"): Board {
  return { id: uid(), title, items: [], view: { x: 0, y: 0, z: 1 }, updated: Date.now(), paper: "dots" };
}

/** The name for a new board: "Board" and the first number past the boards there are. */
export function nextBoardTitle(list: BoardMeta[]): string {
  const taken = new Set(list.map(m => m.title.trim().toLowerCase()));
  let n = list.length + 1;
  while (taken.has(`board ${n}`)) n++;
  return `Board ${n}`;
}

/** Screen point to board point, for a view that pans by (x, y) and zooms by z. */
export const toWorld = (v: Board["view"], sx: number, sy: number): Pt => [(sx - v.x) / v.z, (sy - v.y) / v.z];

/** Zooms about a screen point so the spot under the pointer stays still. */
export function zoomAt(v: Board["view"], sx: number, sy: number, factor: number): Board["view"] {
  const z = clamp(v.z * factor, MIN_Z, MAX_Z);
  const k = z / v.z;
  return { z, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k };
}

/** Thins a stroke: drops points closer than `gap`, keeps the last one. */
export function thin(pts: Pt[], gap: number): Pt[] {
  if (pts.length < 3) return pts;
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = out[out.length - 1];
    if (Math.hypot(pts[i][0] - px, pts[i][1] - py) >= gap) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A smooth SVG path through the points (midpoint quadratic curves). */
export function smoothPath(pts: Pt[]): string {
  if (!pts.length) return "";
  if (pts.length === 1) { const [x, y] = pts[0]; return `M${x} ${y}l0.01 0`; }
  let d = `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const l = pts[pts.length - 1];
  return d + `L${l[0].toFixed(2)} ${l[1].toFixed(2)}`;
}

/** The brush swells in the middle of a stroke and tapers at both ends: a filled outline. */
export function brushOutline(pts: Pt[], size: number): string {
  if (pts.length < 2) return smoothPath(pts);
  const n = pts.length, left: Pt[] = [], right: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const t = i / (n - 1);
    const w = (size / 2) * (0.25 + 0.75 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.04)));
    left.push([pts[i][0] - (dy / len) * w, pts[i][1] + (dx / len) * w]);
    right.push([pts[i][0] + (dy / len) * w, pts[i][1] - (dx / len) * w]);
  }
  const ring = [...left, ...right.reverse()];
  return smoothPath(ring) + "Z";
}

/** A pen line whose width follows the pen's pressure and speed, thin at both ends: a filled outline. */
export function inkOutline(pts: Pt[], maxWidth: number, k = 1): string {
  const R = maxWidth / 2;
  if (pts.length === 1) { const [x, y] = pts[0]; const r = R * (pts[0][2] ?? 1); return `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0Z`; }
  const n = pts.length;
  const sm: Pt[] = pts.map((p, i) => {
    if (i === 0 || i === n - 1) return p;
    const a = pts[i - 1], b = pts[i + 1];
    return [(a[0] + p[0] * 2 + b[0]) / 4, (a[1] + p[1] * 2 + b[1]) / 4, p[2] ?? 1];
  });
  const left: Pt[] = [], right: Pt[] = [];
  let ex = 0, ey = 0, er = 0, sx = 0, sy = 0, sr = 0;
  for (let i = 0; i < n; i++) {
    const a = sm[Math.max(0, i - 1)], b = sm[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const edge = Math.min(i, n - 1 - i);
    const taper = Math.min(1, 0.28 + (edge / 5) * 0.72);
    const r = Math.max(0.35 * k, R * (sm[i][2] ?? 1) * taper);
    const nx = -dy / len, ny = dx / len;
    left.push([sm[i][0] + nx * r, sm[i][1] + ny * r]);
    right.push([sm[i][0] - nx * r, sm[i][1] - ny * r]);
    if (i === 0) { sx = -nx; sy = -ny; sr = r; }
    if (i === n - 1) { ex = nx; ey = ny; er = r; }
  }
  // Round the two ends with a half circle each.
  const cap = (c: Pt, nx: number, ny: number, r: number, flip: number): Pt[] => {
    const out: Pt[] = [], base = Math.atan2(ny, nx);
    for (let k = 1; k < 6; k++) { const a = base - flip * (Math.PI * k) / 6; out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]); }
    return out;
  };
  void sx; void sy;
  const last = sm[n - 1], first = sm[0];
  const startAngle = Math.atan2(left[0][1] - first[1], left[0][0] - first[0]);
  const startCap: Pt[] = [];
  for (let k = 1; k < 6; k++) { const a = startAngle + (Math.PI * k) / 6; startCap.push([first[0] + Math.cos(a) * sr, first[1] + Math.sin(a) * sr]); }
  const ring = [...left, ...cap(last, ex, ey, er, 1), ...right.reverse(), ...startCap.reverse()];
  return smoothPath(ring) + "Z";
}

export function starPath(cx: number, cy: number, r: number): string {
  let d = "";
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    d += `${i ? "L" : "M"}${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`;
  }
  return d + "Z";
}

/** Points where a star stamp lands along a path, spaced by the star's size. */
export function stampPoints(pts: Pt[], gap: number): Pt[] {
  if (!pts.length) return [];
  const out: Pt[] = [pts[0]];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= gap) out.push(p);
  }
  return out;
}

export interface Box { x: number; y: number; w: number; h: number }

const EXTENT = new WeakMap<Pt[], [number, number, number, number]>();
/** The box around a stroke's points. Points are never changed in place, so it is worked out once. */
function extentOf(pts: Pt[]): [number, number, number, number] {
  const kept = EXTENT.get(pts);
  if (kept) return kept;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  const made: [number, number, number, number] = [x0, y0, x1, y1];
  EXTENT.set(pts, made);
  return made;
}

export function boundsOf(it: Item, items: Item[] = []): Box {
  switch (it.t) {
    case "link": return linkBounds(it, items);
    case "stroke": {
      const pad = scaledWidth(it) / 2 + 2 * (it.k ?? 1);
      const [x0, y0, x1, y1] = extentOf(it.pts);
      if (!isFinite(x0)) return { x: 0, y: 0, w: 0, h: 0 };
      return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
    }
    case "shape": return { x: Math.min(it.x, it.x + it.w), y: Math.min(it.y, it.y + it.h), w: Math.abs(it.w), h: Math.abs(it.h) };
    case "text": {
      if (it.h) return { x: it.x, y: it.y, w: it.w, h: it.h };
      const per = Math.max(1, Math.floor(it.w / (it.size * 0.56)));
      const lines = it.text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0);
      return { x: it.x, y: it.y, w: it.w, h: lines * it.size * 1.4 + 6 };
    }
    case "sticky": return { x: it.x, y: it.y, w: it.w, h: it.h };
  }
}

export const hits = (a: Box, b: Box) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
export const contains = (b: Box, x: number, y: number, slack = 0) => x >= b.x - slack && x <= b.x + b.w + slack && y >= b.y - slack && y <= b.y + b.h + slack;

function distSeg(px: number, py: number, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((px - a[0]) * dx + (py - a[1]) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

/** True when a point is on (or within `slack` of) the item. Strokes need a near touch, boxes are solid. */
export function touches(it: Item, x: number, y: number, slack: number, items: Item[] = []): boolean {
  if (it.t === "link") return touchesLink(it, x, y, slack, items);
  if (it.t === "stroke") {
    const reach = scaledWidth(it) / 2 + slack;
    if (!contains(boundsOf(it), x, y, slack + (it.pen === "stars" ? it.size : 0))) return false;
    if (it.pts.length === 1) return Math.hypot(x - it.pts[0][0], y - it.pts[0][1]) <= reach + (it.pen === "stars" ? it.size : 0);
    for (let i = 1; i < it.pts.length; i++) if (distSeg(x, y, it.pts[i - 1], it.pts[i]) <= reach + (it.pen === "stars" ? it.size : 0)) return true;
    return false;
  }
  if (it.t === "shape") {
    const b = boundsOf(it);
    const sw = shapeWidth(it.size) * (it.k ?? 1);
    if (!contains(b, x, y, slack + sw)) return false;
    // A shape is picked by its outline, not by empty space inside it, unless it is small or filled.
    if (b.w < 40 * (it.k ?? 1) || b.h < 40 * (it.k ?? 1) || (it.kind !== "arrow" && paintOf(it) !== "outline")) return true;
    const inner = { x: b.x + slack + sw, y: b.y + slack + sw, w: b.w - 2 * (slack + sw), h: b.h - 2 * (slack + sw) };
    return it.kind === "arrow" ? true : !contains(inner, x, y);
  }
  return contains(boundsOf(it), x, y, slack);
}

export function topItemAt(items: Item[], x: number, y: number, slack: number): Item | null {
  for (let i = items.length - 1; i >= 0; i--) if (touches(items[i], x, y, slack, items)) return items[i];
  return null;
}

/** The view that fits every item with a margin; the home view when the board is empty. */
export function fitView(items: Item[], width: number, height: number): Board["view"] {
  if (!items.length) return { x: width / 2, y: height / 2, z: 1 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) { const b = boundsOf(it, items); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  const m = 96, z = clamp(Math.min((width - m * 2) / Math.max(1, x1 - x0), (height - m * 2) / Math.max(1, y1 - y0)), MIN_Z, 1.5);
  return { z, x: width / 2 - ((x0 + x1) / 2) * z, y: height / 2 - ((y0 + y1) / 2) * z };
}

export function moveItem(it: Item, dx: number, dy: number): Item {
  // An end tied to something follows that thing; only a free end is moved.
  if (it.t === "link") return { ...it, a: it.a.id ? it.a : { ...it.a, x: it.a.x + dx, y: it.a.y + dy }, b: it.b.id ? it.b : { ...it.b, x: it.b.x + dx, y: it.b.y + dy } };
  if (it.t === "stroke") return { ...it, pts: it.pts.map(([x, y, p]) => (p === undefined ? [x + dx, y + dy] : [x + dx, y + dy, p]) as Pt) };
  return { ...it, x: it.x + dx, y: it.y + dy } as Item;
}

/** Rounds a stroke's points to what can be seen, which keeps the saved board small. */
export function tidyInk(s: Stroke): Stroke {
  const n = (s.k ?? 1) < 0.5 ? 1000 : 100, r = (v: number) => Math.round(v * n) / n;
  return { ...s, pts: s.pts.map(([x, y, p]) => (p === undefined ? [r(x), r(y)] : [r(x), r(y), p]) as Pt) };
}

/** Takes away everything the eraser passes on its way from one place to another. */
export function eraseAlong(items: Item[], from: Pt, to: Pt, reach: number): Item[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / reach)), gone = new Set<string>();
  for (const it of items) {
    for (let i = 0; i <= steps; i++) {
      if (touches(it, from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, reach, items)) { gone.add(it.id); break; }
    }
  }
  return gone.size ? removeItems(items, gone) : items;
}

/** Reads a saved board back safely: anything damaged is dropped, never thrown. */
export function parseBoard(text: string | null): Board | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw.id !== "string" || !Array.isArray(raw.items)) return null;
    const items = (raw.items as Item[]).filter(it => it && typeof it.id === "string" && ["stroke", "shape", "text", "sticky", "link"].includes(it.t) && (it.t !== "stroke" || (Array.isArray(it.pts) && it.pts.length > 0)) && (it.t !== "link" || (!!it.a && !!it.b && Number.isFinite(it.a.x) && Number.isFinite(it.b.x))));
    const v = raw.view ?? {};
    return {
      id: raw.id, title: typeof raw.title === "string" ? raw.title : "Untitled board", items,
      view: { x: Number(v.x) || 0, y: Number(v.y) || 0, z: clamp(Number(v.z) || 1, MIN_Z, MAX_Z) },
      updated: Number(raw.updated) || Date.now(),
      paper: cleanPaper(raw.paper),
    };
  } catch { return null; }
}

export function parseIndex(text: string | null): BoardMeta[] {
  if (!text) return [];
  try {
    const raw = JSON.parse(text);
    return Array.isArray(raw) ? raw.filter((b: BoardMeta) => b && typeof b.id === "string").map((b: BoardMeta) => ({ id: b.id, title: String(b.title ?? "Untitled board"), updated: Number(b.updated) || 0 })) : [];
  } catch { return []; }
}

/** The store name for a board's file. Store names allow only a-z, 0-9, - and _. */
export const boardStoreName = (id: string) => `board-${id.toLowerCase().replace(/[^a-z0-9]/g, "")}`;

// ---- Arrows: the lines that join things -----------------------------------------------------------

const GAP = 8;
const unit = (x: number, y: number): Pt => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
const centreOf = (b: Box): Pt => [b.x + b.w / 2, b.y + b.h / 2];
const f1 = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;

/** What an arrow can be tied to. */
export const attachable = (it: Item) => it.t === "text" || it.t === "sticky" || (it.t === "shape" && it.kind !== "arrow");
/** The two items an arrow is tied to, which is all its drawing needs. */
export const linkEnds = (a?: Item, b?: Item): Item[] => [a, b].filter((i): i is Item => !!i);
const targetOf = (a: Anchor, items: Item[]) => (a.id ? items.find(i => i.id === a.id && attachable(i)) : undefined);

/** Where the line from a box's centre toward a point leaves the box, with a little air. */
function edgePoint(b: Box, toward: Pt, oval: boolean): Pt {
  const c = centreOf(b);
  let dx = toward[0] - c[0], dy = toward[1] - c[1];
  if (!dx && !dy) dy = -1;
  const len = Math.hypot(dx, dy), hw = Math.max(1, b.w / 2), hh = Math.max(1, b.h / 2);
  const t = oval ? 1 / Math.hypot(dx / hw, dy / hh) : Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return [c[0] + dx * t + (dx / len) * GAP, c[1] + dy * t + (dy / len) * GAP];
}
/** The middle of one named side of a box, with a little air. */
export function sidePoint(b: Box, side: Side, gap = GAP): Pt {
  const c = centreOf(b);
  return side === "t" ? [c[0], b.y - gap] : side === "b" ? [c[0], b.y + b.h + gap] : side === "l" ? [b.x - gap, c[1]] : [b.x + b.w + gap, c[1]];
}
/** The four places on a box where an arrow can be tied, without the air. */
export const portsOf = (b: Box): { side: Side; at: Pt }[] => (["t", "r", "b", "l"] as Side[]).map(side => ({ side, at: sidePoint(b, side, 0) }));
/** The middle of the side of a box that faces a point, for right-angled lines. */
function sideOf(b: Box, toward: Pt, axis: "h" | "v"): Pt {
  const c = centreOf(b);
  return axis === "h" ? [toward[0] >= c[0] ? b.x + b.w + GAP : b.x - GAP, c[1]] : [c[0], toward[1] >= c[1] ? b.y + b.h + GAP : b.y - GAP];
}

/** A line through the points with softly rounded corners. */
function polyPath(pts: Pt[], r: number): string {
  let d = `M${f1(pts[0])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const rr = Math.min(r, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const u = unit(b[0] - a[0], b[1] - a[1]), v = unit(c[0] - b[0], c[1] - b[1]);
    d += `L${f1([b[0] - u[0] * rr, b[1] - u[1] * rr])}Q${f1(b)} ${f1([b[0] + v[0] * rr, b[1] + v[1] * rr])}`;
  }
  return d + `L${f1(pts[pts.length - 1])}`;
}
/** The point a fraction of the way along a polyline. */
function along(pts: Pt[], f: number): Pt {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let want = total * f;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (want <= seg || i === pts.length - 1) { const t = seg ? Math.min(1, want / seg) : 0; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; }
    want -= seg;
  }
  return pts[0];
}

export interface LinkGeo {
  /** Where the line starts and ends, at the tips of the heads. */
  p0: Pt; p1: Pt;
  /** The line itself, a little shorter where a head sits on it. */
  path: string; pts: Pt[]; mid: Pt;
  /** The direction of travel at the start and at the end. */
  d0: Pt; d1: Pt;
}

/** A thin arrow has a head in proportion, so small arrows drawn zoomed in look right. */
export const headLen = (size: number) => (size < 2.5 ? size * 5.1 : 7 + size * 2.3);

function route(l: Link, s: Pt, e: Pt, axis: "h" | "v", axisEnd: "h" | "v" = axis): { path: string; pts: Pt[]; mid: Pt; d0: Pt; d1: Pt } {
  const dx = e[0] - s[0], dy = e[1] - s[1], dist = Math.hypot(dx, dy), chord = unit(dx, dy);
  if (l.route === "curve" && dist > 1) {
    const k = l.bend * dist * 0.5, nx = -dy / dist, ny = dx / dist;
    const c: Pt = [(s[0] + e[0]) / 2 + nx * k, (s[1] + e[1]) / 2 + ny * k];
    const pts: Pt[] = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24, u = 1 - t; pts.push([u * u * s[0] + 2 * u * t * c[0] + t * t * e[0], u * u * s[1] + 2 * u * t * c[1] + t * t * e[1]]); }
    const v0 = Math.hypot(c[0] - s[0], c[1] - s[1]) > 1e-6 ? unit(c[0] - s[0], c[1] - s[1]) : chord;
    const v1 = Math.hypot(e[0] - c[0], e[1] - c[1]) > 1e-6 ? unit(e[0] - c[0], e[1] - c[1]) : chord;
    return { path: `M${f1(s)}Q${f1(c)} ${f1(e)}`, pts, mid: pts[12], d0: v0, d1: v1 };
  }
  if (l.route === "elbow" && dist > 1) {
    const f = 0.5 + clamp(l.bend, -1, 1) * 0.4;
    const raw: Pt[] = axis !== axisEnd ? [s, axis === "h" ? [e[0], s[1]] : [s[0], e[1]], e] : axis === "h" ? [s, [s[0] + dx * f, s[1]], [s[0] + dx * f, e[1]], e] : [s, [s[0], s[1] + dy * f], [e[0], s[1] + dy * f], e];
    const pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 0.5);
    if (pts.length >= 2) {
      const n = pts.length;
      return { path: polyPath(pts, 14), pts, mid: along(pts, 0.5), d0: unit(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), d1: unit(pts[n - 1][0] - pts[n - 2][0], pts[n - 1][1] - pts[n - 2][1]) };
    }
  }
  return { path: `M${f1(s)}L${f1(e)}`, pts: [s, e], mid: [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], d0: chord, d1: chord };
}

/** The line an arrow draws, worked out from what its ends are tied to. */
export function linkGeometry(l: Link, items: Item[]): LinkGeo {
  const ta = targetOf(l.a, items), tb = targetOf(l.b, items);
  const ra: Pt = ta ? centreOf(boundsOf(ta, items)) : [l.a.x, l.a.y];
  const rb: Pt = tb ? centreOf(boundsOf(tb, items)) : [l.b.x, l.b.y];
  // Right-angled lines leave across the wider empty gap between the two boxes: sideways if they sit side by side, up and down if they are stacked.
  const half = (it: Item | undefined): Pt => { if (!it) return [0, 0]; const bx = boundsOf(it, items); return [bx.w / 2, bx.h / 2]; };
  const ha = half(ta), hb = half(tb);
  const gapX = Math.max(0, Math.abs(rb[0] - ra[0]) - ha[0] - hb[0]), gapY = Math.max(0, Math.abs(rb[1] - ra[1]) - ha[1] - hb[1]);
  const around: "h" | "v" = gapX > gapY || (gapX === gapY && Math.abs(rb[0] - ra[0]) >= Math.abs(rb[1] - ra[1])) ? "h" : "v";
  const flat = (s?: Side) => (s === "l" || s === "r" ? "h" : "v");
  const axis: "h" | "v" = ta && l.a.side ? flat(l.a.side) : around;
  const axisEnd: "h" | "v" = tb && l.b.side ? flat(l.b.side) : ta && l.a.side ? axis : around;
  const end = (a: Anchor, t: Item | undefined, other: Pt): Pt => {
    if (!t) return [a.x, a.y];
    const b = boundsOf(t, items);
    if (a.side) return sidePoint(b, a.side);
    return l.route === "elbow" ? sideOf(b, other, axis) : edgePoint(b, other, t.t === "shape" && t.kind === "ellipse");
  };
  const p0 = end(l.a, ta, rb), p1 = end(l.b, tb, ra);
  const first = route(l, p0, p1, axis, axisEnd);
  // A solid head sits on the end of the line, so the line stops where the head begins.
  const cut = (kind: Head) => (kind === "arrow" ? headLen(l.size) * 0.78 : kind === "dot" ? headLen(l.size) * 0.64 : 0);
  const c0 = cut(l.tail), c1 = cut(l.head);
  let g = first;
  if ((c0 || c1) && Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > c0 + c1 + 4) {
    g = route(l, [p0[0] + first.d0[0] * c0, p0[1] + first.d0[1] * c0], [p1[0] - first.d1[0] * c1, p1[1] - first.d1[1] * c1], axis, axisEnd);
  }
  return { ...g, p0, p1, d0: first.d0, d1: first.d1 };
}

/** The drawing of one end of an arrow. `dir` points away from the line. */
export function headShape(kind: Head, tip: Pt, dir: Pt, size: number, col: string): string {
  if (kind === "none") return "";
  const L = headLen(size), n: Pt = [-dir[1], dir[0]];
  const at = (back: number, side: number) => `${(tip[0] - dir[0] * back + n[0] * side).toFixed(1)} ${(tip[1] - dir[1] * back + n[1] * side).toFixed(1)}`;
  const line = `fill="none" stroke="${col}" stroke-width="${size}" stroke-linecap="round" stroke-linejoin="round"`;
  if (kind === "arrow") return `<path d="M${at(0, 0)}L${at(L, L * 0.34)}L${at(L * 0.78, 0)}L${at(L, -L * 0.34)}Z" fill="${col}" stroke="${col}" stroke-width="${Math.max(0.6, size * 0.3)}" stroke-linejoin="round"/>`;
  if (kind === "open") return `<path d="M${at(L * 0.9, L * 0.45)}L${at(0, 0)}L${at(L * 0.9, -L * 0.45)}" ${line}/>`;
  if (kind === "bar") return `<path d="M${at(0, L * 0.45)}L${at(0, -L * 0.45)}" ${line}/>`;
  const r = L * 0.32, c = at(r, 0).split(" ");
  return `<circle cx="${c[0]}" cy="${c[1]}" r="${r.toFixed(1)}" fill="${col}"/>`;
}

export function linkBounds(l: Link, items: Item[]): Box {
  const g = linkGeometry(l, items);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [...g.pts, g.p0, g.p1]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const pad = headLen(l.size) * 0.5 + l.size;
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
}

function touchesLink(l: Link, x: number, y: number, slack: number, items: Item[]): boolean {
  const g = linkGeometry(l, items), reach = Math.max(l.size / 2, 2.5) + slack;
  for (let i = 1; i < g.pts.length; i++) if (distSeg(x, y, g.pts[i - 1], g.pts[i]) <= reach) return true;
  return Math.hypot(x - g.p1[0], y - g.p1[1]) <= headLen(l.size) * 0.5 + slack || Math.hypot(x - g.p0[0], y - g.p0[1]) <= headLen(l.size) * 0.5 + slack;
}

/** Takes items away. Arrows that were tied to them stay where they were, now free. */
export function removeItems(items: Item[], gone: Set<string>): Item[] {
  const keep = items.filter(i => !gone.has(i.id));
  return keep.map(i => {
    if (i.t !== "link" || !((i.a.id && gone.has(i.a.id)) || (i.b.id && gone.has(i.b.id)))) return i;
    const g = linkGeometry(i, items);
    return { ...i, a: i.a.id && gone.has(i.a.id) ? { x: g.p0[0], y: g.p0[1] } : i.a, b: i.b.id && gone.has(i.b.id) ? { x: g.p1[0], y: g.p1[1] } : i.b };
  });
}

/** An arrow end tied to something is made free, at the place it is drawn now. */
export function freeEnds(l: Link, items: Item[], keep: Set<string>): Link {
  const g = linkGeometry(l, items);
  return {
    ...l,
    a: l.a.id && !keep.has(l.a.id) ? { x: g.p0[0], y: g.p0[1] } : l.a,
    b: l.b.id && !keep.has(l.b.id) ? { x: g.p1[0], y: g.p1[1] } : l.b,
  };
}

/** The port of an item that a point is close to, topmost item first. */
export function portAt(items: Item[], x: number, y: number, reach: number, not?: string): { item: Item; side: Side } | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!attachable(it) || it.id === not) continue;
    for (const p of portsOf(boundsOf(it, items))) if (Math.hypot(p.at[0] - x, p.at[1] - y) <= reach) return { item: it, side: p.side };
  }
  return undefined;
}

/** The thing under a point that an arrow end can be tied to, topmost first. */
export function attachAt(items: Item[], x: number, y: number, slack: number, not?: string): Item | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!attachable(it) || it.id === not) continue;
    if (contains(boundsOf(it, items), x, y, slack)) return it;
  }
  return undefined;
}

export const DEFAULT_LINK = { route: "straight" as Route, head: "arrow" as Head, tail: "none" as Head, dash: "solid" as Dash, size: 2.5, color: INK };
