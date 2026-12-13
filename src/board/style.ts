// The whiteboard's looks: the shape outlines, how a shape is painted, the page it is drawn on,
// and the choices remembered between visits. No React here, so it can be tested alone.
import { COLORS, DEFAULT_SIZES, PAPER_LIST, PEN_LIST, cleanPaper, type Dash, type Paint, type Paper, type Pen, type ShapeKind, type TextAlign, type TextFont } from "./model.ts";

export { PAPER_LIST, cleanPaper, type Paint, type Paper };

export const PAINTS: Paint[] = ["outline", "tint", "solid"];

/** The shapes on offer, in the order they are shown. The corner-to-corner arrow is an older board's shape, still drawn. */
export const SHAPE_LIST: Exclude<ShapeKind, "arrow">[] = ["rect", "pill", "ellipse", "diamond", "triangle", "hexagon", "star", "bubble"];

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** A shape's outline as SVG path data, inside the box x, y, w, h. */
export function shapeOutline(kind: ShapeKind, x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2, cy = y + h / 2;
  const poly = (pts: [number, number][]) => `M${pts.map(([a, b]) => `${f(a)} ${f(b)}`).join("L")}Z`;
  const rounded = (r: number) => {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    return `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`;
  };
  switch (kind) {
    case "rect": return rounded(Math.min(9, w / 6, h / 6));
    case "pill": return rounded(Math.min(w, h) / 2);
    case "ellipse": return `M${f(x)} ${f(cy)}A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(x + w)} ${f(cy)}A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(x)} ${f(cy)}Z`;
    case "diamond": return poly([[cx, y], [x + w, cy], [cx, y + h], [x, cy]]);
    case "triangle": return poly([[cx, y], [x + w, y + h], [x, y + h]]);
    case "hexagon": { const k = Math.min(w * 0.25, h * 0.58); return poly([[x + k, y], [x + w - k, y], [x + w, cy], [x + w - k, y + h], [x + k, y + h], [x, cy]]); }
    case "star": {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1;
        // A five-point star is not as tall as it is wide; it is stretched to fill the box.
        // The points reach from -1 (top) to 0.809 (lower tips) and ±0.951 across.
        pts.push([cx + (Math.cos(a) * r * (w / 2)) / 0.951, y + ((Math.sin(a) * r + 1) / 1.809) * h]);
      }
      return poly(pts);
    }
    case "bubble": {
      // A rounded box with a short tail at the lower left, like a speech bubble.
      const body = h * 0.8, r = Math.min(14, w / 5, body / 3), b = y + body;
      const t0 = x + Math.min(w * 0.18, 28), t1 = t0 + Math.min(w * 0.16, 22);
      return `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(b - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(b)}H${f(t1)}L${f(t0 - 4)} ${f(y + h)}L${f(t0)} ${f(b)}H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(b - r)}V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`;
    }
    default: return "";
  }
}

/** Dashes that scale with the line, so a thick dashed line still looks dashed. */
export function dashArray(dash: Dash | undefined, width: number): string {
  if (dash === "dashed") return `${f(width * 3.2 + 2)} ${f(width * 2.4 + 3)}`;
  if (dash === "dotted") return `0.01 ${f(width * 2.2 + 2)}`;
  return "";
}

// ---- the page -------------------------------------------------------------------------------

export const PAPER_NAMES: Record<Paper, string> = {
  plain: "Clean",
  white: "White",
  black: "Black",
  dots: "Dots",
  grid: "Grid",
  lines: "Ruled",
  kraft: "Kraft",
  blueprint: "Blueprint",
  chalk: "Chalkboard",
};
/** Papers with their own colour, whatever the app theme. The rest follow the theme. */
export const PAPER_COLOR: Partial<Record<Paper, string>> = { white: "#ffffff", black: "#0e0f11", kraft: "#d9c6a5", blueprint: "#1f4e8c", chalk: "#2c3a33" };
/** Papers dark enough that ink is drawn light on them. */
export const darkPaper = (paper: Paper) => paper === "black" || paper === "blueprint" || paper === "chalk";


// ---- what is remembered between visits --------------------------------------------------------

export interface WordStyle { font: TextFont; size: number; bold: boolean; italic: boolean; align: TextAlign }
export interface Kept {
  color: string;
  pen: Pen;
  sizes: Record<Pen, number>;
  shape: Exclude<ShapeKind, "arrow">;
  paint: Paint;
  dash: Dash;
  shapeSize: number;
  /** New text and new notes start the way the last ones were left. */
  text: WordStyle;
  note: WordStyle;
}

export const DEFAULT_KEPT: Kept = {
  color: COLORS[0],
  pen: "pen",
  sizes: DEFAULT_SIZES,
  shape: "rect",
  paint: "outline",
  dash: "solid",
  shapeSize: 5,
  text: { font: "sans", size: 28, bold: false, italic: false, align: "left" },
  note: { font: "sans", size: 17, bold: false, italic: false, align: "left" },
};

const FONTS_OK: TextFont[] = ["sans", "serif", "mono", "hand", "ink"];
const ALIGNS_OK: TextAlign[] = ["left", "center", "right"];
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, lo: number, hi: number, otherwise: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : otherwise);
const one = <T extends string>(v: unknown, list: readonly T[], otherwise: T): T => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : otherwise);

function cleanWords(v: unknown, base: WordStyle): WordStyle {
  const r = obj(v);
  return {
    font: one(r.font, FONTS_OK, base.font),
    size: num(r.size, 10, 120, base.size),
    bold: typeof r.bold === "boolean" ? r.bold : base.bold,
    italic: typeof r.italic === "boolean" ? r.italic : base.italic,
    align: one(r.align, ALIGNS_OK, base.align),
  };
}

export function parseKept(text: string | null | undefined): Kept {
  let raw: Record<string, unknown> = {};
  try { raw = obj(text ? JSON.parse(text) : null); } catch { raw = {}; }
  const sizes = obj(raw.sizes);
  return {
    color: typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : DEFAULT_KEPT.color,
    pen: one(raw.pen, PEN_LIST, DEFAULT_KEPT.pen),
    sizes: Object.fromEntries(Object.entries(DEFAULT_SIZES).map(([k, d]) => [k, num(sizes[k], 1, 40, d)])) as Record<Pen, number>,
    shape: one(raw.shape, SHAPE_LIST, DEFAULT_KEPT.shape),
    paint: one(raw.paint, PAINTS, DEFAULT_KEPT.paint),
    dash: one(raw.dash, ["solid", "dashed", "dotted"] as const, DEFAULT_KEPT.dash),
    shapeSize: num(raw.shapeSize, 1, 40, DEFAULT_KEPT.shapeSize),
    text: cleanWords(raw.text, DEFAULT_KEPT.text),
    note: cleanWords(raw.note, DEFAULT_KEPT.note),
  };
}

/** The look of a piece of text or a note, to start the next one the same way. */
export function wordStyleOf(it: { font?: TextFont; size?: number; bold?: boolean; italic?: boolean; align?: TextAlign }, base: WordStyle): WordStyle {
  return cleanWords({ font: it.font, size: it.size, bold: it.bold ?? false, italic: it.italic ?? false, align: it.align }, base);
}
