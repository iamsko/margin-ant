/** Date-specific time blocks in local wall-clock minutes. */

export const DAY_START = 0;
export const DAY_END = 24 * 60; // midnight
export const SNAP = 15;

export const BLOCK_COLORS = [
  { id: "sage", label: "Sage", hex: "#7f9d8b" },
  { id: "slate", label: "Slate", hex: "#7b93ad" },
  { id: "sand", label: "Sand", hex: "#c2a373" },
  { id: "clay", label: "Clay", hex: "#b88c86" },
  { id: "lilac", label: "Lilac", hex: "#9a90b8" },
  { id: "stone", label: "Stone", hex: "#8a8f96" },
] as const;

export type BlockColorId = (typeof BLOCK_COLORS)[number]["id"];

export interface PlanBlock {
  id: string;
  name: string;
  /** Minutes from midnight. */
  start: number;
  end: number;
  color: BlockColorId;
  done: boolean;
  /** Minutes before start to remind (0 = at start), or null for no reminder. */
  remind: number | null;
}

export const REMIND_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: "No reminder" },
  { value: 0, label: "At start" },
  { value: 5, label: "5 minutes before" },
  { value: 10, label: "10 minutes before" },
  { value: 15, label: "15 minutes before" },
  { value: 30, label: "30 minutes before" },
];

export interface QuickBlock {
  name: string;
  minutes: number;
  color: BlockColorId;
}

export const QUICK_BLOCKS: QuickBlock[] = [
  { name: "Deep work", minutes: 90, color: "slate" },
  { name: "Workout", minutes: 60, color: "clay" },
  { name: "Meal", minutes: 45, color: "sand" },
  { name: "Admin", minutes: 30, color: "stone" },
  { name: "Wind down", minutes: 45, color: "lilac" },
];

export function colorHex(id: string): string {
  return BLOCK_COLORS.find((c) => c.id === id)?.hex ?? BLOCK_COLORS[0].hex;
}

export const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

export const snap = (m: number) => Math.round(m / SNAP) * SNAP;

export function parsePlan(json: string): PlanBlock[] {
  try {
    const raw = JSON.parse(json);
    if (!Array.isArray(raw)) return [];
    const out: PlanBlock[] = [];
    for (const b of raw) {
      if (!b || typeof b.start !== "number" || typeof b.end !== "number") continue;
      const start = clamp(Math.round(b.start), DAY_START, DAY_END - SNAP);
      const end = clamp(Math.round(b.end), start + SNAP, DAY_END);
      out.push({
        id: typeof b.id === "string" ? b.id : crypto.randomUUID(),
        name: typeof b.name === "string" ? b.name : "",
        start,
        end,
        color: BLOCK_COLORS.some((c) => c.id === b.color) ? b.color : "sage",
        done: Boolean(b.done),
        remind:
          typeof b.remind === "number" && b.remind >= 0 ? Math.round(b.remind) : null,
      });
    }
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  } catch {
    return [];
  }
}

/** "9:30 am" style label. */
export function fmtTime(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const suffix = h24 < 12 ? "am" : "pm";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${suffix}`;
}

/** Hour label for the timeline gutter: "5 am", "12 pm". */
export function fmtHour(hour: number): string {
  const h = hour % 24;
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${suffix}`;
}

export function fmtDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  if (r === 0) return `${h} h`;
  return `${h} h ${r} min`;
}

export function nowMinutes(d = new Date()): number {
  return d.getHours() * 60 + d.getMinutes();
}

/** Side-by-side columns for blocks that overlap in time. */
export function layoutBlocks(
  blocks: PlanBlock[]
): Map<string, { col: number; cols: number }> {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end);
  const result = new Map<string, { col: number; cols: number }>();
  let cluster: PlanBlock[] = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const assigned = new Map<string, number>();
    for (const b of cluster) {
      let col = colEnds.findIndex((end) => end <= b.start);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(b.end);
      } else {
        colEnds[col] = b.end;
      }
      assigned.set(b.id, col);
    }
    for (const b of cluster) {
      result.set(b.id, { col: assigned.get(b.id) ?? 0, cols: colEnds.length });
    }
    cluster = [];
  };

  for (const b of sorted) {
    if (cluster.length > 0 && b.start >= clusterEnd) flush();
    cluster.push(b);
    clusterEnd = cluster.length === 1 ? b.end : Math.max(clusterEnd, b.end);
  }
  flush();
  return result;
}

/** First gap of `minutes` at or after `from`, falling back to the day start. */
export function findSlot(
  blocks: PlanBlock[],
  minutes: number,
  from: number
): { start: number; end: number } {
  const sorted = [...blocks].sort((a, b) => a.start - b.start);
  const tryFrom = (begin: number) => {
    let start = clamp(Math.ceil(begin / SNAP) * SNAP, DAY_START, DAY_END - minutes);
    for (const b of sorted) {
      if (b.end <= start) continue;
      if (b.start >= start + minutes) break;
      start = Math.ceil(b.end / SNAP) * SNAP;
    }
    return start + minutes <= DAY_END ? start : null;
  };
  const start = tryFrom(from) ?? tryFrom(DAY_START) ?? DAY_START;
  return { start, end: Math.min(DAY_END, start + minutes) };
}

export interface PlanStats {
  plannedMinutes: number;
  freeMinutes: number;
  done: number;
  total: number;
}

/** Planned time merges overlaps so double-booked time is counted once. */
export function planStats(blocks: PlanBlock[]): PlanStats {
  const sorted = [...blocks].sort((a, b) => a.start - b.start);
  let planned = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const b of sorted) {
    if (curEnd < 0 || b.start > curEnd) {
      if (curEnd >= 0) planned += curEnd - curStart;
      curStart = b.start;
      curEnd = b.end;
    } else {
      curEnd = Math.max(curEnd, b.end);
    }
  }
  if (curEnd >= 0) planned += curEnd - curStart;
  return {
    plannedMinutes: planned,
    freeMinutes: DAY_END - DAY_START - planned,
    done: blocks.filter((b) => b.done).length,
    total: blocks.length,
  };
}

export interface Guidance {
  headline: string;
  detail: string;
  /** 0..1 progress through the current block, when one is running. */
  progress: number | null;
}

/** Plain-language read on where the day stands. */
export function guidance(
  blocks: PlanBlock[],
  now: number,
  isToday: boolean
): Guidance {
  const stats = planStats(blocks);
  if (blocks.length === 0) {
    return {
      headline: "Nothing planned yet",
      detail: isToday
        ? "Click the timeline or pick a quick block to shape your day."
        : "Click the timeline or pick a quick block to plan this day.",
      progress: null,
    };
  }
  if (!isToday) {
    return {
      headline: `${fmtDuration(stats.plannedMinutes)} planned`,
      detail: `${stats.done} of ${stats.total} blocks done · ${fmtDuration(stats.freeMinutes)} unplanned.`,
      progress: null,
    };
  }

  const current = blocks.find((b) => b.start <= now && now < b.end);
  const upcoming = blocks.filter((b) => b.start > now).sort((a, b) => a.start - b.start);
  const next = upcoming[0];

  if (current) {
    const left = current.end - now;
    const progress = clamp((now - current.start) / (current.end - current.start), 0, 1);
    const name = current.name || "Untitled";
    let detail: string;
    if (left <= 10 && next) {
      detail = `Wrap up soon, then ${next.name || "Untitled"} at ${fmtTime(next.start)}.`;
    } else if (next) {
      detail = `${fmtDuration(left)} left. Next: ${next.name || "Untitled"} at ${fmtTime(next.start)}.`;
    } else {
      detail = `${fmtDuration(left)} left. This is the last block of the day.`;
    }
    return { headline: name, detail, progress };
  }

  if (next) {
    const gap = next.start - now;
    if (gap > 90) {
      return {
        headline: `Free for ${fmtDuration(gap)}`,
        detail: `Long gap before ${next.name || "Untitled"} at ${fmtTime(next.start)}. Good time to fit in something that matters.`,
        progress: null,
      };
    }
    if (gap > 30) {
      return {
        headline: `Free for ${fmtDuration(gap)}`,
        detail: `Take a break or a quick task before ${next.name || "Untitled"}.`,
        progress: null,
      };
    }
    return {
      headline: `${next.name || "Untitled"} in ${fmtDuration(gap)}`,
      detail: "Get ready. Start at " + fmtTime(next.start) + ".",
      progress: null,
    };
  }

  const left = DAY_END - now;
  if (stats.done === stats.total) {
    return {
      headline: "Everything is done",
      detail: `All ${stats.total} blocks complete. ${fmtDuration(left)} left in the day.`,
      progress: null,
    };
  }
  return {
    headline: "Plan complete for today",
    detail: `${stats.total - stats.done} of ${stats.total} blocks not marked done. ${fmtDuration(left)} left.`,
    progress: null,
  };
}
