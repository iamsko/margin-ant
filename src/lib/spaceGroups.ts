// How spaces become the squares on the Spaces page.
import type { Slot } from "./spaceOrder";

export type Stacked = { id: string; name: string; stack_id: string | null };
export type GridItem<S extends Stacked> =
  | { kind: "space"; key: string; space: S }
  | { kind: "stack"; key: string; stack: { id: string; name: string }; spaces: S[] };

/**
 * One square for each space on its own, and one for each group, where its first space is. A group made
 * on its own stays, even with one space or none; the empty ones come first so they are easy to fill.
 */
export function gridItems<S extends Stacked>(spaces: readonly S[], stacks: readonly { id: string; name: string }[]): GridItem<S>[] {
  const members = new Map<string, S[]>();
  for (const space of spaces) {
    if (space.stack_id) members.set(space.stack_id, [...(members.get(space.stack_id) ?? []), space]);
  }
  const named = new Map(stacks.map((s) => [s.id, s]));
  const empty = stacks
    .filter((s) => !members.has(s.id))
    .map((stack): GridItem<S> => ({ kind: "stack", key: `stack:${stack.id}`, stack, spaces: [] }));
  const placed = spaces.flatMap((space): GridItem<S>[] => {
    const together = space.stack_id ? members.get(space.stack_id)! : [];
    // A lone space is a group only if the group is known; older ones with no name on record need two.
    if (together.length === 0 || (together.length < 2 && !named.has(space.stack_id!))) return [{ kind: "space", key: space.id, space }];
    if (together[0] !== space) return [];
    const id = space.stack_id!;
    return [{ kind: "stack", key: `stack:${id}`, stack: named.get(id) ?? { id, name: "Stack" }, spaces: together }];
  });
  return [...empty, ...placed];
}

/** The order of the spaces once the squares are in the given order. */
export function flatOrder<S extends Stacked>(keys: readonly string[], items: readonly GridItem<S>[]): string[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  return keys.flatMap((key) => {
    const item = byKey.get(key);
    if (!item) return [];
    return item.kind === "space" ? [item.space.id] : item.spaces.map((space) => space.id);
  });
}

/** What dropping on this part of a square means. The middle third means onto it. */
export function dropZone({ x, y }: { x: number; y: number }, square: Slot): "before" | "onto" | "after" | null {
  if (x < square.x || x > square.x + square.width || y < square.y || y > square.y + square.height) return null;
  const across = (x - square.x) / square.width;
  return across < 1 / 3 ? "before" : across > 2 / 3 ? "after" : "onto";
}

const NARROWEST = 170;
const MOST = 8;

/** The next number of squares to a row. Bigger squares mean fewer of them. */
export function nextColumns(current: number, bigger: boolean, width: number): number {
  const most = Math.max(2, Math.min(MOST, Math.floor(width / NARROWEST)));
  return Math.max(2, Math.min(most, current + (bigger ? -1 : 1)));
}
