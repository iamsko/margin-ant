// The highlight pens. Marker is the smooth wash. The other three leave a waxy crayon stroke with rough edges:
// behind the words, right over them, or under them. A note stores the pen as data-pen and the colour as data-color.
// This file decides colours and draws the strokes; styles/pens.css lays them on the words.
import { DEFAULT_HIGHLIGHT, markerInk, readableInk } from "./highlight.ts";

export const PENS = [
  { id: "marker", name: "Marker", about: "A smooth wash of colour" },
  { id: "crayon", name: "Crayon", about: "A rough stroke behind the words" },
  { id: "cross", name: "Cross out", about: "A rough stroke over the words" },
  { id: "line", name: "Underline", about: "A rough line under the words" },
] as const;
export type PenId = (typeof PENS)[number]["id"];
export const penOf = (value: unknown): PenId => PENS.find((p) => p.id === value)?.id ?? "marker";

/** Wax is stronger than marker ink: the same nine names, in full colour. */
const WAX: Record<string, string> = {
  "#fef08a": "#f7c917", "#bbf7d0": "#3fa35a", "#bfdbfe": "#2f6fdb", "#fbcfe8": "#ea5c9d", "#fed7aa": "#f07f23",
  "#ddd6fe": "#7f56cc", "#a5f3fc": "#1ba39c", "#fecaca": "#d92e20", "#e5e7eb": "#77736c",
};
export const penInk = (pen: PenId, colour: string): string => (pen === "marker" ? markerInk(colour) : WAX[colour.toLowerCase()] ?? colour);

/** The words stay as they are under a line and under a cross-out. On a solid stroke they turn dark or light, whichever reads. */
export function penStyle(pen: PenId, colour: string): string {
  const ink = penInk(pen, colour);
  return pen === "crayon" ? `--hl: ${ink}; --hl-text: ${readableInk(ink)}` : `--hl: ${ink}`;
}

// ---- which pen and colour were used last ----

export interface PenChoice { pen: PenId; colours: Record<PenId, string> }
const RED = "#FECACA";
export const FIRST_CHOICE: PenChoice = { pen: "crayon", colours: { marker: DEFAULT_HIGHLIGHT, crayon: RED, cross: RED, line: RED } };
const safe = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

export function readChoice(raw: string | null): PenChoice {
  let saved: Partial<PenChoice> | null = null;
  try { saved = JSON.parse(raw || "null"); } catch { /* start fresh */ }
  if (!saved || typeof saved !== "object") return FIRST_CHOICE;
  const colours = { ...FIRST_CHOICE.colours };
  for (const { id } of PENS) if (safe(saved.colours?.[id])) colours[id] = saved.colours[id];
  return { pen: PENS.some((p) => p.id === saved!.pen) ? saved.pen! : FIRST_CHOICE.pen, colours };
}

// ---- drawing the strokes ----

/** Pixels: how tall a stroke is drawn, and how long. Long enough for the widest line at normal text sizes. */
export const TALL = 72, LONG = 4608, CAP = 22;
/** Where the wax lies, from the top of the line (0) to the bottom (1), and half its thickness. */
const SHAPES: Record<Exclude<PenId, "marker">, { middle: number; half: number }> = {
  crayon: { middle: 0.5, half: 0.44 },
  cross: { middle: 0.52, half: 0.31 },
  line: { middle: 0.9, half: 0.075 },
};

/** The same stroke every time, so nothing flickers when a note is opened again. */
function dice(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** A slow wander, like a hand moving along the line. */
function wander(roll: () => number, step: number, length: number) {
  const knots = Array.from({ length: Math.ceil(length / step) + 2 }, () => roll() * 2 - 1);
  return (x: number) => { const i = Math.floor(x / step), t = x / step - i, e = t * t * (3 - 2 * t); return knots[i] * (1 - e) + knots[i + 1] * e; };
}

/** Clumps of wax: soft random hills, `size` pixels wide, from 0 to 1. */
function clumps(roll: () => number, size: number, width: number, height: number) {
  const across = Math.ceil(width / size) + 2, dots = Float32Array.from({ length: across * (Math.ceil(height / size) + 2) }, roll);
  return (x: number, y: number) => {
    const i = Math.floor(x / size), j = Math.floor(y / size), u = x / size - i, v = y / size - j, at = j * across + i;
    return (dots[at] * (1 - u) + dots[at + 1] * u) * (1 - v) + (dots[at + across] * (1 - u) + dots[at + across + 1] * u) * v;
  };
}

/** How solid the wax is at every pixel, 0 to 255: a full body, an edge that breaks into crumbs, blunt round ends, and a few bare specks. */
export function strokeAlpha(pen: Exclude<PenId, "marker">, width: number, height: number, seed = 7): Uint8ClampedArray {
  const { middle, half } = SHAPES[pen], roll = dice(seed);
  const drift = wander(roll, 420, width), top = wander(roll, 46, width), bottom = wander(roll, 40, width), press = wander(roll, 90, width);
  const crumbs = clumps(roll, 2.6, width, height), lumps = clumps(roll, 6, width, height), bare = clumps(roll, 2.2, width, height);
  const alpha = new Uint8ClampedArray(width * height);
  const thick = half * height, edge = Math.max(1.5, Math.min(3.4, thick * 0.13)), blunt = 2.1;
  for (let x = 0; x < width; x++) {
    // The body leans a little as it goes, but starts and ends level, so the ends always meet it.
    const near = Math.min(1, (Math.min(x, width - 1 - x) + 1) / (CAP * 6));
    const centre = middle * height + drift(x) * height * 0.02 * near;
    const up = thick - edge + top(x) * thick * 0.05 * near, down = thick - edge + bottom(x) * thick * 0.05 * near;
    // How far into a rounded end this is: 0 in the body, 1 at the very tip.
    const tip = Math.max(0, 1 - (Math.min(x, width - 1 - x) + 0.5) / CAP);
    for (let y = 0; y < height; y++) {
      const reach = y < centre ? up : down, off = Math.abs(y - centre) / reach;
      const inside = tip ? (1 - (off ** blunt + tip ** blunt) ** (1 / blunt)) * Math.min(reach, CAP) : reach - Math.abs(y - centre);
      if (inside < -edge * 1.6) continue;
      let wax = inside / edge + (crumbs(x, y) * 0.65 + lumps(x, y) * 0.35 - 0.5) * 3.4 + 0.35;
      if (inside > edge && bare(x, y) > 0.945 - Math.max(0, -press(x)) * 0.05) wax = -1;
      alpha[y * width + x] = Math.max(0, Math.min(255, (wax * 1.7 + 0.5) * 255));
    }
  }
  return alpha;
}

const made = new Set<string>();
let sheet: HTMLStyleElement | null = null;

const address = (canvas: HTMLCanvasElement) => new Promise<string>((done) => canvas.toBlob((blob) => done(blob ? URL.createObjectURL(blob) : ""), "image/png"));

function cut(alpha: Uint8ClampedArray, from: number, width: number, ink: number[]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = TALL;
  const image = new ImageData(width, TALL);
  for (let y = 0; y < TALL; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4;
    image.data[at] = ink[0]; image.data[at + 1] = ink[1]; image.data[at + 2] = ink[2];
    image.data[at + 3] = alpha[y * LONG + from + x];
  }
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return canvas;
}

/** Makes sure the stroke for this pen and colour exists. Until it does, the words show a plain band. */
export function wantPen(pen: PenId, colour: string) {
  if (pen === "marker" || typeof document === "undefined") return;
  const key = `${pen} ${colour.toLowerCase()}`;
  if (made.has(key) || !/^#[0-9a-f]{6}$/i.test(colour)) return;
  made.add(key);
  // After the words are on screen: a stroke takes a few hundredths of a second to draw.
  window.setTimeout(() => void (async () => {
    const hex = penInk(pen, colour), ink = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    const alpha = strokeAlpha(pen, LONG, TALL);
    const [left, middle, right] = await Promise.all([cut(alpha, 0, CAP, ink), cut(alpha, CAP, LONG - CAP, ink), cut(alpha, LONG - CAP, CAP, ink)].map(address));
    if (!sheet) { sheet = document.createElement("style"); sheet.id = "pens"; document.head.append(sheet); }
    sheet.append(`mark[data-pen="${pen}"][data-color="${colour}" i] { --pen-left: url("${left}"); --pen-middle: url("${middle}"); --pen-right: url("${right}"); }\n`);
  })(), 0);
}

/** Draws the stroke along the words, left to right, once. */
export function paintIn(mark: HTMLElement) {
  if (!mark.dataset.pen || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rows = [...mark.getClientRects()], tall = rows[0]?.height ?? 0;
  if (!tall) return;
  const longest = Math.max(...rows.map((r) => r.width)), tile = (LONG / TALL) * tall;
  const from = -tile, to = Math.min(0, longest - tile);
  // The stroke's own rough end leads the way; the finished end cap takes over at the last moment.
  const at = (x: number, cap: string) => ({ backgroundPosition: `0 0, ${cap} 0, ${x}px 0, 0 0`, backgroundRepeat: "no-repeat" });
  mark.animate(
    [{ ...at(from, "-99px") }, { ...at(to, "-99px"), offset: 0.98 }, { ...at(to, "-99px") }],
    { duration: Math.min(620, 260 + longest * 0.45), easing: "cubic-bezier(.45, .05, .35, 1)" },
  );
}
