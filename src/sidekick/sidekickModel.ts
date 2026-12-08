// The Sidekick's workspace: excerpts cut from the note, comments attached to them, text boxes,
// pictures, handwritten ink, and lines linking any two of them. Pure data and geometry only.

export type Tone = "amber" | "rose" | "cyan" | "violet" | "green";
export const TONES: Tone[] = ["amber", "cyan", "rose", "violet", "green"];

export type ItemKind = "excerpt" | "comment" | "text" | "image";
export type Item = {
  id: string;
  kind: ItemKind;
  x: number; y: number;
  /** Width; the height follows the content. */
  w: number;
  text: string;
  /** Excerpts keep the piece of the note as it looked. */
  html?: string;
  tone: Tone;
  /** Where an excerpt came from. */
  source?: { noteId: string; title: string };
  /** A picture's media address. */
  src?: string;
  /** A comment belongs to this item and is joined to it with a speech-bubble neck. */
  on?: string;
};
export type Link = { id: string; from: string; to: string };
export type Stroke = { id: string; tone: Tone; width: number; points: [number, number][] };
export type View = { x: number; y: number; zoom: number };
export type SidekickDoc = { version: 2; items: Item[]; links: Link[]; ink: Stroke[]; view?: View };

export const emptySidekick = (): SidekickDoc => ({ version: 2, items: [], links: [], ink: [] });

type OldNode = { id: string; kind: string; x: number; y: number; width?: number; text?: string; html?: string; src?: string; source?: { noteId: string; title: string } };

/** Opens anything saved before: this format, or the earlier graph-based one. */
export function readSidekick(raw: unknown): SidekickDoc {
  if (!raw || typeof raw !== "object") return emptySidekick();
  const doc = raw as Partial<SidekickDoc> & { nodes?: OldNode[]; edges?: { id: string; from?: { node?: string }; to?: { node?: string } }[] };
  if (doc.version === 2 && Array.isArray(doc.items)) {
    return { version: 2, items: doc.items, links: Array.isArray(doc.links) ? doc.links : [], ink: Array.isArray(doc.ink) ? doc.ink : [], view: doc.view };
  }
  const items: Item[] = (doc.nodes ?? []).filter(n => n && n.id).map(n => ({
    id: n.id, kind: n.kind === "excerpt" ? "excerpt" : n.kind === "image" ? "image" : "text",
    x: n.x, y: n.y, w: n.width ?? (n.kind === "excerpt" ? 240 : 220), text: n.text ?? "", html: n.html, src: n.src, source: n.source, tone: "amber" as Tone,
  }));
  const ids = new Set(items.map(i => i.id));
  const links: Link[] = (doc.edges ?? []).flatMap(e => e.from?.node && e.to?.node && ids.has(e.from.node) && ids.has(e.to.node)
    ? [{ id: e.id, from: e.from.node, to: e.to.node }] : []);
  return { version: 2, items, links, ink: [] };
}

/** Removing an item also removes its comments and any links to it. */
export function removeItem(doc: SidekickDoc, id: string): SidekickDoc {
  const gone = new Set([id, ...doc.items.filter(i => i.on === id).map(i => i.id)]);
  return { ...doc, items: doc.items.filter(i => !gone.has(i.id)), links: doc.links.filter(l => !gone.has(l.from) && !gone.has(l.to)) };
}

/** Moving an item carries its comments along. */
export function moveItem(doc: SidekickDoc, id: string, dx: number, dy: number): SidekickDoc {
  return { ...doc, items: doc.items.map(i => i.id === id || i.on === id ? { ...i, x: i.x + dx, y: i.y + dy } : i) };
}

export type Box = { x: number; y: number; w: number; h: number };

/** A soft S-curve between two points, leaving and arriving sideways. */
export function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  const dir = b.x >= a.x ? 1 : -1;
  return `M${a.x},${a.y} C${a.x + dx * dir},${a.y} ${b.x - dx * dir},${b.y} ${b.x},${b.y}`;
}

/** Where a link should leave a box to head towards a point: the middle of the nearest side. */
export function anchor(box: Box, toward: { x: number; y: number }): { x: number; y: number } {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (Math.abs(dx) * box.h > Math.abs(dy) * box.w) return { x: dx > 0 ? box.x + box.w : box.x, y: cy };
  return { x: cx, y: dy > 0 ? box.y + box.h : box.y };
}

/**
 * The neck of a speech bubble joining a comment to the item it is about: wide where it meets the
 * comment and narrowing towards the item, like the comments in a reading workspace.
 */
export function bubbleNeck(item: Box, comment: Box): string {
  const right = comment.x >= item.x + item.w / 2;
  const ix = right ? item.x + item.w : item.x;
  const iy = Math.min(Math.max(comment.y + comment.h / 2, item.y + 10), item.y + item.h - 10);
  const cx = right ? comment.x : comment.x + comment.w;
  const top = comment.y + Math.min(14, comment.h / 3), bottom = comment.y + comment.h - Math.min(14, comment.h / 3);
  const mid = (ix + cx) / 2;
  const tip = 6;
  return `M${cx},${top} C${mid},${top} ${mid},${iy - tip} ${ix},${iy - tip} L${ix},${iy + tip} C${mid},${iy + tip} ${mid},${bottom} ${cx},${bottom} Z`;
}

/** Smooth ink: a path through the points using midpoints as curve ends. */
export function inkPath(points: [number, number][]): string {
  if (!points.length) return "";
  if (points.length < 3) return `M${points.map(p => p.join(",")).join(" L")}`;
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i], [nx, ny] = points[i + 1];
    d += ` Q${x},${y} ${(x + nx) / 2},${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0]},${last[1]}`;
}

export const clampZoom = (z: number) => Math.min(2.5, Math.max(0.3, z));
