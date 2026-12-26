// The board's drawings as canvas marks. They are read from the same SVG text the picture export uses,
// so the screen and the export always match. Drawings are kept for as long as the item they belong to.
import { linkEnds, type Item, type Pt, type Stroke } from "./model.ts";
import { svgOf } from "./svg.ts";

interface Look { fill: string | null; fillOpacity: number; stroke: string | null; strokeOpacity: number; width: number }
export type Mark =
  | ({ t: "path"; d: string; dash: number[]; multiply: boolean; made?: Path2D } & Look)
  | ({ t: "circle"; x: number; y: number; r: number } & Look)
  | ({ t: "text"; x: number; y: number; text: string; font: string } & Look);

const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot);/g, (_, k: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[k] as string);

/** Reads the paths, circles and labels out of one item's SVG. */
export function marksOf(svg: string): Mark[] {
  const out: Mark[] = [];
  for (const m of svg.matchAll(/<(path|circle|text)\s([^>]*?)\/?>(?:([^<]*)<\/text>)?/g)) {
    const at: Record<string, string> = {};
    for (const a of m[2].matchAll(/([\w-]+)="([^"]*)"/g)) at[a[1]] = a[2];
    const colour = (v: string | undefined) => (v && v !== "none" ? v : null);
    const look: Look = { fill: colour(at.fill), fillOpacity: +(at["fill-opacity"] ?? 1), stroke: colour(at.stroke), strokeOpacity: +(at["stroke-opacity"] ?? 1), width: +(at["stroke-width"] ?? 1) };
    if (m[1] === "path") out.push({ t: "path", d: at.d, dash: (at["stroke-dasharray"] ?? "").split(" ").filter(Boolean).map(Number), multiply: /multiply/.test(at.style ?? ""), ...look });
    else if (m[1] === "circle") out.push({ t: "circle", x: +at.cx, y: +at.cy, r: +at.r, ...look });
    else out.push({ t: "text", x: +at.x, y: +at.y, text: unesc(m[3] ?? ""), font: `${at["font-weight"]} ${at["font-size"]}px ${unesc(at["font-family"])}`, ...look });
  }
  return out;
}

const strokes = new WeakMap<Pt[], { key: string; marks: Mark[] }>();
const others = new WeakMap<Item, { dark: boolean; a?: Item; b?: Item; marks: Mark[] }>();

function strokeMarks(s: Stroke, dark: boolean): Mark[] {
  const key = `${s.pen} ${s.color} ${s.size} ${s.k ?? 1} ${dark}`, kept = strokes.get(s.pts);
  if (kept?.key === key) return kept.marks;
  const marks = marksOf(svgOf(s, false, dark));
  strokes.set(s.pts, { key, marks });
  return marks;
}

/** The marks of an item on the board. An arrow is drawn again only when it, or something it is tied to, has changed. */
export function itemMarks(it: Item, dark: boolean, byId: Map<string, Item>): Mark[] {
  if (it.t === "text" || it.t === "sticky") return [];
  if (it.t === "stroke") return strokeMarks(it, dark);
  const a = it.t === "link" && it.a.id ? byId.get(it.a.id) : undefined, b = it.t === "link" && it.b.id ? byId.get(it.b.id) : undefined;
  const kept = others.get(it);
  if (kept && kept.dark === dark && kept.a === a && kept.b === b) return kept.marks;
  const marks = marksOf(svgOf(it, false, dark, linkEnds(a, b)));
  others.set(it, { dark, a, b, marks });
  return marks;
}

export function paintMarks(g: CanvasRenderingContext2D, marks: Mark[], paper: string, dark: boolean) {
  for (const m of marks) {
    g.lineWidth = m.width; g.lineCap = "round"; g.lineJoin = "round";
    if (m.t === "text") {
      // A label has a halo of paper behind it, so the line does not run through its letters.
      g.font = m.font; g.textAlign = "center"; g.textBaseline = "middle";
      g.strokeStyle = paper; g.strokeText(m.text, m.x, m.y);
      g.fillStyle = m.fill ?? "#000"; g.fillText(m.text, m.x, m.y);
      continue;
    }
    let path: Path2D;
    if (m.t === "path") path = m.made ??= new Path2D(m.d);
    else { path = new Path2D(); path.arc(m.x, m.y, m.r, 0, Math.PI * 2); }
    const multiply = m.t === "path" && m.multiply && !dark, dashed = m.t === "path" && m.dash.length > 0;
    if (multiply) g.globalCompositeOperation = "multiply";
    if (dashed) g.setLineDash((m as { dash: number[] }).dash);
    if (m.fill) { g.globalAlpha = m.fillOpacity; g.fillStyle = m.fill; g.fill(path); }
    if (m.stroke) { g.globalAlpha = m.strokeOpacity; g.strokeStyle = m.stroke; g.stroke(path); }
    g.globalAlpha = 1;
    if (dashed) g.setLineDash([]);
    if (multiply) g.globalCompositeOperation = "source-over";
  }
}
