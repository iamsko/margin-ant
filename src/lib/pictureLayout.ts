// The geometry of loose pictures in a note: resizing from any handle, lining up while dragging,
// and the space text leaves around them. No React or editor imports, so all of it can be tested.

export interface Box { x: number; y: number; w: number; h: number }
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const MIN_PICTURE = 40;
/** Space kept between a picture and the text beside it. */
export const TEXT_GAP = 16;
/** Text is not squeezed into a strip narrower than this; it goes below the picture instead. */
export const MIN_TEXT = 160;
const SNAP = 6;

/** Corners keep the picture's shape. Sides change one direction only, which crops it. The opposite edge stays put. */
export function resizeBox(start: Box, handle: Handle, dx: number, dy: number, maxW = Infinity): Box {
  const west = handle.includes("w"), north = handle.includes("n");
  const side = handle.length === 1;
  let w = start.w + (handle.includes("e") ? dx : west ? -dx : 0);
  let h = start.h + (handle.includes("s") ? dy : north ? -dy : 0);
  if (side) {
    w = Math.min(Math.max(w, MIN_PICTURE), maxW);
    h = Math.max(h, MIN_PICTURE);
  } else {
    // Follow whichever direction the pointer went further in.
    const byW = w / start.w, byH = h / start.h;
    const least = MIN_PICTURE / Math.min(start.w, start.h);
    const scale = Math.min(Math.max(Math.abs(byW - 1) >= Math.abs(byH - 1) ? byW : byH, least), maxW / start.w);
    w = start.w * scale;
    h = start.h * scale;
  }
  return { x: west ? start.x + start.w - w : start.x, y: north ? start.y + start.h - h : start.y, w, h };
}

/** `resizeBox` for a turned picture: the pointer is read along its own edges, and the far corner stays where it is on the page. */
export function resizeTurned(start: Box, handle: Handle, dx: number, dy: number, degrees: number, maxW = Infinity): Box {
  if (!degrees) return resizeBox(start, handle, dx, dy, maxW);
  const a = degrees * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const box = resizeBox(start, handle, dx * cos + dy * sin, dy * cos - dx * sin, maxW);
  // How far the middle moved along the picture's own edges, turned back to the page.
  const mx = box.x + box.w / 2 - start.x - start.w / 2, my = box.y + box.h / 2 - start.y - start.h / 2;
  return {
    ...box,
    x: start.x + start.w / 2 + mx * cos - my * sin - box.w / 2,
    y: start.y + start.h / 2 + mx * sin + my * cos - box.h / 2,
  };
}

/** The angle while turning: whole degrees, steps of 15 when asked, and an easy stop at each quarter. */
export function turnTo(degrees: number, steps = false): number {
  const quarter = Math.round(degrees / 90) * 90;
  const at = steps ? Math.round(degrees / 15) * 15 : Math.abs(degrees - quarter) <= 3 ? quarter : Math.round(degrees);
  const turned = ((at % 360) + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
}

export type Arranged = "row" | "column";
/** The gap left between pictures that are lined up. */
export const PICTURE_GAP = 12;

/**
 * Lines pictures up from the top left of the group: a row at one height, or a column at one width.
 * Gives each one's new middle and how much to scale it, in the order they came in.
 */
export function arrange(boxes: readonly Box[], way: Arranged, room = Infinity): { cx: number; cy: number; scale: number }[] {
  if (!boxes.length) return [];
  const row = way === "row";
  const order = boxes.map((_, i) => i).sort((i, j) => {
    const a = boxes[i], b = boxes[j];
    return row ? a.x + a.w / 2 - b.x - b.w / 2 : a.y + a.h / 2 - b.y - b.h / 2;
  });
  const gaps = PICTURE_GAP * (boxes.length - 1);
  const same = boxes.reduce((sum, b) => sum + (row ? b.h : b.w), 0) / boxes.length;
  const total = boxes.reduce((sum, b) => sum + b.w * (same / b.h), 0);
  const size = row ? Math.min(same, same * (room - gaps) / total) : Math.min(same, room);
  const wide = row ? total * size / same + gaps : size;
  const left = Math.max(0, Math.min(Math.min(...boxes.map(b => b.x)), room - wide));
  let along = row ? left : Math.min(...boxes.map(b => b.y));
  const top = Math.min(...boxes.map(b => b.y));
  const out: { cx: number; cy: number; scale: number }[] = [];
  for (const i of order) {
    const b = boxes[i], scale = size / (row ? b.h : b.w), w = b.w * scale, h = b.h * scale;
    out[i] = row ? { cx: along + w / 2, cy: top + h / 2, scale } : { cx: left + w / 2, cy: along + h / 2, scale };
    along += (row ? w : h) + PICTURE_GAP;
  }
  return out;
}

export interface Snapped { x: number; y: number; guideX: number | null; guideY: number | null }

/** Nudges a dragged picture into line with the text column and the other pictures when it is nearly there. */
export function snapMove(box: Box, columnW: number, others: readonly Box[], reach = SNAP): Snapped {
  const nearest = (edges: number[], lines: number[], beside: [number, number][]) => {
    let best: { by: number; at: number } | null = null;
    for (const line of lines) for (const edge of edges) {
      const by = line - edge;
      if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at: line };
    }
    // One gap away from the picture next to it.
    for (const [edge, line] of beside) if (Math.abs(line - edge) <= reach && (!best || Math.abs(line - edge) < Math.abs(best.by))) best = { by: line - edge, at: line };
    return best;
  };
  const x = nearest([box.x, box.x + box.w / 2, box.x + box.w],
    [0, columnW / 2, columnW, ...others.flatMap(o => [o.x, o.x + o.w / 2, o.x + o.w])],
    others.flatMap(o => [[box.x, o.x + o.w + PICTURE_GAP], [box.x + box.w, o.x - PICTURE_GAP]] as [number, number][]));
  const y = nearest([box.y, box.y + box.h / 2, box.y + box.h], others.flatMap(o => [o.y, o.y + o.h / 2, o.y + o.h]),
    others.flatMap(o => [[box.y, o.y + o.h + PICTURE_GAP], [box.y + box.h, o.y - PICTURE_GAP]] as [number, number][]));
  return { x: box.x + (x?.by ?? 0), y: box.y + (y?.by ?? 0), guideX: x?.at ?? null, guideY: y?.at ?? null };
}

/** A loose picture as laid out now. `anchor` is the top of the place in the text it belongs to. */
export interface Placed extends Box { id: number; anchor: number }
interface Band { top: number; bottom: number; w: number }
/** An invisible float, starting at the anchor of picture `id`, whose shape the text flows around. */
export interface Spacer { id: number; side: "left" | "right"; width: number; height: number; shape: string }

function mergeBands(bands: Band[]): Band[] {
  const out: Band[] = [];
  for (const band of [...bands].sort((a, b) => a.top - b.top)) {
    const last = out[out.length - 1];
    if (last && band.top <= last.bottom) {
      last.bottom = Math.max(last.bottom, band.bottom);
      last.w = Math.max(last.w, band.w);
    } else out.push({ ...band });
  }
  return out;
}

/**
 * Where text must not go. Pictures whose stretches of the page touch share one float a side,
 * because two floats on the same side would push each other out of place.
 */
export function textSpacers(pictures: readonly Placed[], columnW: number): Spacer[] {
  const items = pictures
    .filter(p => p.w > 0 && p.h > 0 && p.x < columnW && p.x + p.w > 0)
    .map(p => ({ ...p, from: Math.min(p.anchor, p.y), to: p.y + p.h + TEXT_GAP / 2 }))
    .sort((a, b) => a.from - b.from || a.anchor - b.anchor);
  const groups: (typeof items)[] = [];
  let reach = -Infinity;
  for (const item of items) {
    if (item.from < reach) groups[groups.length - 1].push(item);
    else groups.push([item]);
    reach = Math.max(reach, item.to);
  }

  const spacers: Spacer[] = [];
  for (const group of groups) {
    const left: typeof items = [], right: typeof items = [];
    for (const p of group) (p.x + p.w / 2 <= columnW / 2 ? left : right).push(p);
    const fits = (w: number) => columnW - w >= MIN_TEXT ? w : columnW;
    const leftW = (p: Box) => fits(p.x + p.w + TEXT_GAP);
    const rightW = (p: Box) => fits(columnW - p.x + TEXT_GAP);
    const bandOf = (p: Box, w: number): Band => ({ top: p.y - TEXT_GAP / 2, bottom: p.y + p.h + TEXT_GAP / 2, w });
    const widest = (list: typeof items, width: (p: Box) => number) => Math.max(0, ...list.map(width));
    // No room for text between the two sides: one float takes both, and text skips the right-hand pictures' rows.
    const together = left.length > 0 && right.length > 0 && columnW - widest(left, leftW) - widest(right, rightW) < MIN_TEXT;
    const sides = together || !right.length
      ? [{ side: "left" as const, list: [...left, ...right], bands: [...left.map(p => bandOf(p, leftW(p))), ...right.map(p => bandOf(p, columnW))] }]
      : [
        { side: "left" as const, list: left, bands: left.map(p => bandOf(p, leftW(p))) },
        { side: "right" as const, list: right, bands: right.map(p => bandOf(p, rightW(p))) },
      ];
    for (const { side, list, bands } of sides) {
      if (!list.length) continue;
      const first = list.reduce((a, b) => b.anchor < a.anchor ? b : a);
      const merged = mergeBands(bands).map(b => ({ ...b, top: Math.max(0, b.top - first.anchor), bottom: b.bottom - first.anchor })).filter(b => b.bottom > b.top);
      if (!merged.length) continue;
      const width = Math.max(...merged.map(b => b.w));
      const height = merged[merged.length - 1].bottom;
      const px = (n: number) => `${Math.round(n * 10) / 10}px`;
      const edge = side === "left" ? 0 : width;
      const reachTo = (w: number) => side === "left" ? w : width - w;
      const points = [[edge, 0], ...merged.flatMap(b => [[edge, b.top], [reachTo(b.w), b.top], [reachTo(b.w), b.bottom], [edge, b.bottom]]), [edge, height]];
      spacers.push({ id: first.id, side, width, height, shape: `polygon(${points.map(([x, y]) => `${px(x)} ${px(y)}`).join(", ")})` });
    }
  }
  return spacers;
}

/** Keeps a picture reachable in a pane narrower than the one it was placed in. The saved place does not change. */
export function fitToPane(x: number, w: number, columnW: number, before = 0, after = 0): { x: number; w: number } {
  const width = Math.min(w, before + columnW + after);
  return { w: width, x: Math.min(Math.max(x, -before), columnW + after - width) };
}
