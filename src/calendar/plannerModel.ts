import { fromKey, monthGrid, type Occurrence } from "./calendarModel.ts";

export function visibleMonth(cursor: string, start: 0 | 1) {
  const d = fromKey(cursor);
  const grid = monthGrid(d.getFullYear(), d.getMonth(), start);
  return grid.slice(0, fromKey(grid[35]).getMonth() === d.getMonth() ? 42
    : fromKey(grid[28]).getMonth() === d.getMonth() ? 35 : 28);
}

/** Never show half a card. Reserve space for a count if anything is hidden. */
export function monthCapacity(total: number, height: number, compact: boolean) {
  const row = compact ? 21 : 25;
  const capacity = Math.max(0, Math.floor(height / row));
  const shown = total > capacity ? Math.max(0, Math.floor((height - 19) / row)) : total;
  return { shown, more: total - shown };
}

export const STEP = 15;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const snap = (n: number) => Math.round(n / STEP) * STEP;

export function dragTimes(anchor: number, current?: number) {
  const at = clamp(Math.floor(anchor / STEP) * STEP, 0, 1440 - STEP);
  const to = current === undefined ? Math.min(1440, at + 60) : clamp(snap(current), 0, 1440);
  return to < at ? { start: to, end: at } : { start: at, end: Math.max(at + STEP, to) };
}

export function shiftTimes(start: number, end: number, offset: number, resize: boolean) {
  const delta = snap(offset);
  if (resize) return { start, end: clamp(end + delta, Math.min(start + STEP, 1440), 1440) };
  const duration = clamp(end - start, 1, 1440);
  const first = clamp(start + delta, 0, 1440 - duration);
  return { start: first, end: first + duration };
}

export function inAllDayRow(o: Occurrence) {
  return o.event.kind === "reminder" || o.event.allDay || o.event.start === null || !(o.first && o.last);
}
