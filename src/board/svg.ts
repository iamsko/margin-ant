// Draws board items as SVG text. The screen and the "copy as image" export share this, so they always match.
import { dashArray, shapeOutline } from "./style.ts";
import { INK, paintOf, boundsOf, brushOutline, headShape, inkJitter, inkOutline, linkGeometry, scaledWidth, shapeWidth, smoothPath, stampPoints, starPath, thin, type Item, type Pt, type TextFont } from "./model.ts";

const hexRe = /^#([0-9a-f]{6})$/i;

/** Mixes two #rrggbb colours; t is how much of b to add. Anything else is returned unchanged. */
export function mixHex(a: string, b: string, t: number): string {
  if (!hexRe.test(a) || !hexRe.test(b)) return a;
  const n = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = (i: number) => Math.round(n(a, i) * (1 - t) + n(b, i) * t).toString(16).padStart(2, "0");
  return `#${c(0)}${c(1)}${c(2)}`;
}

export const LIGHT_INK = "#ececf1";
/** Colours are used as picked; only "ink" turns light on a dark page, so it never disappears. */
export const penColor = (color: string, dark: boolean) => (dark && color === INK ? LIGHT_INK : color);
/** A note's paper: a whisper of its colour on white, or on graphite for a dark page. */
export const stickyFill = (color: string, lift = false) => (lift ? mixHex(color, "#1d2027", 0.86) : mixHex(color, "#ffffff", 0.91));
export const stickyInk = "#23262b";

export const FONT_STACKS: Record<TextFont, string> = {
  sans: "Bahnschrift, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif",
  mono: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
  hand: "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
  ink: "'Ink Free', 'Segoe Script', 'Bradley Hand', 'Segoe Print', cursive",
};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Splits text into lines that fit a width, by a fair estimate of character width. */
export function wrapLines(text: string, width: number, fontSize: number): string[] {
  const per = Math.max(4, Math.floor(width / (fontSize * 0.56)));
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    for (const word of raw.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > per && line) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}

const CACHE = new WeakMap<Item, { lift: boolean; html: string }>();

/** One item as SVG. `lift` is for a dark page. Arrows need the other items, to find what they are tied to. */
export function svgOf(it: Item, exporting = false, lift = false, items: Item[] = []): string {
  // Items are never changed in place, so a drawing can be kept for as long as the item object lives.
  if (exporting || it.t === "link") return draw(it, exporting, lift, items);
  const kept = CACHE.get(it);
  if (kept && kept.lift === lift) return kept.html;
  const html = draw(it, exporting, lift, items);
  CACHE.set(it, { lift, html });
  return html;
}

function draw(it: Item, exporting: boolean, lift: boolean, items: Item[]): string {
  if (it.t === "stroke") {
    const k = it.k ?? 1, w = scaledWidth(it), col = penColor(it.color, lift);
    switch (it.pen) {
      case "highlighter":
        return `<path d="${smoothPath(thin(it.pts, 1.2 * k))}" fill="none" stroke="${col}" stroke-opacity="0.38" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" style="mix-blend-mode:multiply"/>`;
      case "marker":
        return `<path d="${smoothPath(thin(it.pts, 0.8 * k))}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
      case "pencil":
        // Two thin passes, the second a touch lighter and shifted, give the line a pencil's uneven edge.
        return `<path d="${smoothPath(thin(it.pts, 0.7 * k))}" fill="none" stroke="${col}" stroke-opacity="0.82" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>` +
          `<path d="${smoothPath(thin(it.pts.map(([x, y]) => [x + 0.35 * k, y - 0.3 * k] as Pt), 0.9 * k))}" fill="none" stroke="${col}" stroke-opacity="0.35" stroke-width="${w * 0.7}" stroke-linecap="round" stroke-linejoin="round"/>`;
      case "brush":
        return `<path d="${brushOutline(thin(it.pts, 1.5), w)}" fill="${col}" stroke="${col}" stroke-width="0.6" stroke-linejoin="round"/>`;
      case "stars":
        return stampPoints(it.pts, w * 1.15).map(([x, y], i) => `<path d="${starPath(x, y, (w / 2) * (i % 3 === 0 ? 1.15 : i % 3 === 1 ? 0.9 : 1))}" fill="${col}" stroke="${col}" stroke-width="1" stroke-linejoin="round"/>`).join("");
      default:
        return `<path d="${inkOutline(thin(it.pts, 0.6 * k), w + 0.4 * k, k)}" fill="${col}"/>`;
    }
  }
  if (it.t === "shape") {
    const sw = shapeWidth(it.size) * (it.k ?? 1), col = penColor(it.color, lift);
    const { x, y, w, h } = it;
    if (it.kind === "arrow") {
      // An older board's arrow runs corner to corner, with an open head.
      const head = Math.min(26, Math.hypot(w, h) / 3) + sw, a = Math.atan2(h, w);
      const hx = (r: number) => x + w - Math.cos(a + r) * head, hy = (r: number) => y + h - Math.sin(a + r) * head;
      return `<path d="M${x} ${y}L${x + w} ${y + h}M${hx(0.42)} ${hy(0.42)}L${x + w} ${y + h}L${hx(-0.42)} ${hy(-0.42)}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    const paint = paintOf(it);
    const dash = dashArray(it.dash, sw);
    // A wash is a little stronger on a dark page, where a faint one disappears.
    const fill = paint === "solid" ? `fill="${col}" fill-opacity="1"` : paint === "tint" ? `fill="${col}" fill-opacity="${lift ? 0.2 : 0.11}"` : `fill="none"`;
    // A solid shape's edge is a shade darker than its fill, so it keeps a crisp edge.
    const edge = paint === "solid" ? mixHex(col, lift ? "#ffffff" : "#000000", 0.16) : col;
    return `<path d="${shapeOutline(it.kind, x, y, w, h)}" ${fill} stroke="${edge}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
  }
  if (it.t === "link") {
    const geo = linkGeometry(it, items), col = penColor(it.color, lift), w = it.size;
    const dash = it.dash === "dashed" ? ` stroke-dasharray="${(w * 3.4).toFixed(1)} ${(w * 2.6).toFixed(1)}"` : it.dash === "dotted" ? ` stroke-dasharray="0.01 ${(w * 2.4 + 1).toFixed(1)}"` : "";
    const line = `<path d="${geo.path}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;
    const heads = headShape(it.tail, geo.p0, [-geo.d0[0], -geo.d0[1]], w, col) + headShape(it.head, geo.p1, geo.d1, w, col);
    // A label sits on the line, with a halo of paper behind it so the line does not run through the letters.
    const label = it.label?.trim() ? `<text x="${geo.mid[0].toFixed(1)}" y="${geo.mid[1].toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="${esc(FONT_STACKS.sans.replace(/"/g, "'"))}" font-size="${14 + Math.min(w, 8)}" font-weight="500" fill="${col}" stroke="${exporting ? "#ffffff" : "var(--wb-paper)"}" stroke-width="7" stroke-linejoin="round" paint-order="stroke">${esc(it.label.trim())}</text>` : "";
    return line + heads + label;
  }
  if (!exporting) return "";
  // Text and notes are real HTML on screen; for an exported picture they are drawn as SVG text.
  const font = FONT_STACKS[it.font ?? "sans"].replace(/"/g, "'");
  const size = it.t === "text" ? it.size : it.size ?? 16;
  const weight = it.bold ? 700 : it.t === "text" ? 500 : 400;
  const style = it.italic ? "italic" : "normal";
  const anchor = it.align === "center" ? "middle" : it.align === "right" ? "end" : "start";
  const b = boundsOf(it, items);
  const padX = it.t === "sticky" ? 16 : 0;
  const ax = anchor === "middle" ? b.x + b.w / 2 : anchor === "end" ? b.x + b.w - padX : b.x + padX;
  const lines = wrapLines(it.text, b.w - padX * 2, size);
  const top = b.y + (it.t === "sticky" ? 14 : 0);
  const tspan = (line: string, i: number) => {
    const y = top + size * (1.05 + i * 1.4);
    if (it.font !== "ink") return `<tspan x="${ax}" y="${y}">${esc(line)}</tspan>`;
    // Ink text is drawn letter by letter, each turned and lifted a little, as on screen.
    const chars = [...line], seed = `${it.id}:${i}`;
    const js = chars.map((_, k) => inkJitter(seed, k));
    const dy = js.map((j, k) => ((j.dy - (k ? js[k - 1].dy : 0)) * size).toFixed(2)).join(" ");
    return `<tspan x="${ax}" y="${y}" rotate="${js.map(j => j.rot.toFixed(1)).join(" ")}" dy="${dy}">${esc(line)}</tspan>`;
  };
  const text = `<text font-family="${esc(font)}" font-size="${size}" font-weight="${weight}" font-style="${style}" text-anchor="${anchor}" fill="${it.t === "sticky" ? stickyInk : penColor(it.color, false)}">${lines.map((l, i) => `${tspan(l, i)}`).join("")}</text>`;
  return it.t === "sticky" ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12" fill="${stickyFill(it.color)}"/>${text}` : text;
}

/** The whole board as a standalone SVG picture string, with a margin, on a plain paper colour. */
export function boardSvg(items: Item[], paper: string): { svg: string; w: number; h: number } | null {
  if (!items.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) { const b = boundsOf(it, items); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  const m = 48, w = Math.ceil(x1 - x0 + m * 2), h = Math.ceil(y1 - y0 + m * 2);
  const body = items.map(it => svgOf(it, true, false, items)).join("");
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x0 - m} ${y0 - m} ${w} ${h}"><rect x="${x0 - m}" y="${y0 - m}" width="${w}" height="${h}" fill="${paper}"/>${body}</svg>` };
}

/** Draws the board into a PNG picture (scaled up so it stays sharp). */
export async function boardPng(items: Item[], paper: string): Promise<Blob | null> {
  const made = boardSvg(items, paper);
  if (!made) return null;
  const scale = Math.min(2, 4096 / Math.max(made.w, made.h));
  const img = new Image();
  const url = URL.createObjectURL(new Blob([made.svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("picture failed")); img.src = url; });
    const c = document.createElement("canvas");
    c.width = Math.round(made.w * scale); c.height = Math.round(made.h * scale);
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob | null>(done => c.toBlob(done, "image/png"));
  } finally { URL.revokeObjectURL(url); }
}

export type { Pt };
