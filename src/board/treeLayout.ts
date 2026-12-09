// The layout of a skill tree, kept free of storage so it can be tested alone.
import { COLORS, uid, type Item } from "./model.ts";

export interface TreeNode { id: string; label: string; needs?: string[] }

const W = 196, H = 84, GAP_X = 44, GAP_Y = 116;

/** Each skill sits one row below the deepest skill it needs. Rows are ordered to keep arrows short. */
export function layoutTree(nodes: TreeNode[]): Item[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const needs = (n: TreeNode) => (n.needs ?? []).filter(i => byId.has(i) && i !== n.id);
  const level = new Map<string, number>();
  for (const n of nodes) level.set(n.id, 0);
  // Longest path from a root; the pass count is capped so a loop in the input cannot hang it.
  for (let pass = 0; pass < nodes.length; pass++) {
    let moved = false;
    for (const n of nodes) for (const p of needs(n)) {
      const want = (level.get(p) ?? 0) + 1;
      if (want > (level.get(n.id) ?? 0) && want < nodes.length) { level.set(n.id, want); moved = true; }
    }
    if (!moved) break;
  }
  const rows: TreeNode[][] = [];
  for (const n of nodes) (rows[level.get(n.id) ?? 0] ??= []).push(n);
  const slot = new Map<string, number>();
  const items: Item[] = [];
  // Each skill keeps one id, so the arrows can stay tied to it when it is moved.
  const noteId = new Map(nodes.map(n => [n.id, uid()]));
  const pos = new Map<string, { x: number; y: number }>();
  rows.forEach((row, r) => {
    if (!row) return;
    const key = (n: TreeNode) => { const ps = needs(n).map(p => slot.get(p)).filter((v): v is number => v !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0; };
    row.sort((a, b) => key(a) - key(b));
    row.forEach((n, i) => {
      const x = (i - (row.length - 1) / 2) * (W + GAP_X) - W / 2, y = r * (H + GAP_Y);
      slot.set(n.id, x);
      pos.set(n.id, { x, y });
    });
  });
  for (const n of nodes) {
    for (const p of needs(n)) {
      const a = pos.get(p)!, b = pos.get(n.id)!;
      const x0 = a.x + W / 2, y0 = a.y + H + 6, x1 = b.x + W / 2, y1 = b.y - 8;
      items.push({ id: uid(), t: "link", color: COLORS[1], size: 2, a: { x: x0, y: y0, id: noteId.get(p) }, b: { x: x1, y: y1, id: noteId.get(n.id) }, route: "elbow", bend: 0, head: "arrow", tail: "none", dash: "solid" });
    }
  }
  for (const n of nodes) {
    const p = pos.get(n.id)!;
    items.push({ id: noteId.get(n.id)!, t: "sticky", color: COLORS[((level.get(n.id) ?? 0) + 1) % 5], x: p.x, y: p.y, w: W, h: H, text: n.label.trim() });
  }
  return items;
}

