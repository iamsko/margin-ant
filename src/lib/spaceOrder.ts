// Rearranging the squares on the Spaces page.

/** A square's place in the grid, measured from the grid's corner. */
export interface Slot { x: number; y: number; width: number; height: number }

/** The list with one item moved. The same list comes back when nothing changes. */
export function moveTo<T>(list: T[], item: T, index: number): T[] {
  const from = list.indexOf(item);
  const to = Math.max(0, Math.min(list.length - 1, index));
  if (from < 0 || from === to) return list;
  const next = list.slice();
  next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** The place under the pointer, or null between places. Beyond the last square means the end. */
export function slotAt({ x, y }: { x: number; y: number }, slots: readonly Slot[]): number | null {
  const found = slots.findIndex((s) => x >= s.x && x <= s.x + s.width && y >= s.y && y <= s.y + s.height);
  if (found >= 0) return found;
  const last = slots[slots.length - 1];
  if (!last) return null;
  const past = y > last.y + last.height || (y >= last.y && x > last.x + last.width);
  return past ? slots.length - 1 : null;
}

export function columnsIn(slots: readonly Slot[]): number {
  return slots.filter((s) => s.y === slots[0].y).length || 1;
}

/** Where an arrow key takes a square, or null when it cannot go that way. */
export function arrowTarget(from: number, key: string, columns: number, count: number): number | null {
  const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[key];
  const to = from + (step ?? 0);
  return step && to >= 0 && to < count ? to : null;
}
