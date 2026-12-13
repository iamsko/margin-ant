// Soft ink: which bits of text were typed a moment ago, so they can fade in like ink settling on paper.
// Pure bookkeeping, no editor code, so it can be tested on its own.

export interface FreshInk { from: number; to: number; born: number; id: number }

/** How long a typed letter takes to settle, in milliseconds. */
export const INK_LIFE = 650;
/** Longer inserts (pastes, templates, loading a note) appear at once; only typing fades in. */
export const MAX_TYPED = 8;
/** Never track more than this many pieces at once (fast typists, held keys). */
export const MAX_FRESH = 48;

/** Adds newly typed ranges, skipping anything too long to be typing. */
export function addInk(list: FreshInk[], ranges: [number, number][], now: number, nextId: number): FreshInk[] {
  const added: FreshInk[] = [];
  let id = nextId;
  for (const [from, to] of ranges) {
    if (to <= from || to - from > MAX_TYPED) continue;
    added.push({ from, to, born: now, id: id++ });
  }
  if (!added.length) return list;
  const next = list.concat(added);
  return next.length > MAX_FRESH ? next.slice(next.length - MAX_FRESH) : next;
}

/** Moves ranges along after an edit; drops any that were deleted. */
export function mapInk(list: FreshInk[], map: (pos: number, assoc: number) => number): FreshInk[] {
  const out: FreshInk[] = [];
  for (const f of list) {
    const from = map(f.from, 1), to = map(f.to, -1);
    if (to > from) out.push({ ...f, from, to });
  }
  return out;
}

/** Forgets ranges that have finished settling. */
export function pruneInk(list: FreshInk[], now: number, life = INK_LIFE): FreshInk[] {
  const kept = list.filter(f => now - f.born < life);
  return kept.length === list.length ? list : kept;
}

/** Milliseconds until the oldest range has settled, or -1 when nothing is fresh. */
export function nextPrune(list: FreshInk[], now: number, life = INK_LIFE): number {
  if (!list.length) return -1;
  const oldest = Math.min(...list.map(f => f.born));
  return Math.max(0, oldest + life - now);
}
