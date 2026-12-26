import {
  addDays,
  addMonths,
  daysInMonth,
  fromKey,
  startOfWeek,
  todayKey,
  weekdayMon,
} from "./calendarModel.ts";
import { DAY_MIN, LATEST, type Routine, type RoutineBlock } from "./routineModel.ts";

export type Period = "day" | "week" | "month";
export type Measure = "planned" | "checked";
export const shiftPeriod = (date: string, period: Period, by: number) =>
  period === "month" ? addMonths(date, by) : addDays(date, by * (period === "day" ? 1 : 7));

export function periodDates(date: string, period: Period) {
  const d = fromKey(date);
  const first =
    period === "month" ? date.slice(0, 8) + "01" : period === "week" ? startOfWeek(date, 1) : date;
  const count = period === "month" ? daysInMonth(d.getFullYear(), d.getMonth()) : period === "week" ? 7 : 1;
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

function logged(r: Routine, day: string) {
  return Array.isArray(r.log[day]) ? r.log[day] : [];
}

// Older versions stored one ID across several weekdays. The editor now splits it into "id~weekday".
function loggedId(r: Routine, day: string, b: RoutineBlock) {
  const ids = logged(r, day);
  if (ids.includes(b.id)) return b.id;
  const base = b.id.replace(/~[0-6]x*$/, "");
  return base !== b.id && ids.includes(base) && r.blocks.some((x) => x.id === base && x.day0 !== b.day0)
    ? base
    : undefined;
}

export const isBlockDone = (r: Routine, day: string, b: RoutineBlock) => loggedId(r, day, b) !== undefined;

function snapshots(r: Routine, day: string) {
  const saved = r.completed?.[day];
  return Array.isArray(saved) ? saved.filter((b) => b && typeof b.id === "string") : [];
}

/** The key is the date of the schedule column, even for blocks running past midnight. */
export function setBlockDone(
  r: Routine,
  day: string,
  b: RoutineBlock,
  done: boolean,
  today = todayKey(),
): Routine {
  const id = loggedId(r, day, b);
  if (done === (id !== undefined) || day > today || (done && b.start >= DAY_MIN && day === today)) return r;
  const log = { ...r.log },
    completed = { ...r.completed };
  const ids = logged(r, day).filter((x) => x !== id);
  const saved = snapshots(r, day).filter((x) => x.id !== b.id && x.id !== id);
  if (done) {
    ids.push(b.id);
    saved.push({ ...b });
  }
  if (ids.length) log[day] = ids;
  else delete log[day];
  if (saved.length) completed[day] = saved;
  else delete completed[day];
  return { ...r, log, completed };
}

export type Entry = { day: string; block: RoutineBlock; start: number; end: number; done: boolean };
type Slice = { start: number; end: number; block: RoutineBlock };
type Minutes = Record<Measure, number>;
export type Breakdown = Minutes & {
  id: string;
  name: string;
  color: string;
  days: number;
  checkedDays: number;
};
const minutes = (): Minutes => ({ planned: 0, checked: 0 });
const usable = (b: RoutineBlock) =>
  b &&
  Number.isInteger(b.start) &&
  Number.isInteger(b.end) &&
  Number.isInteger(b.day0) &&
  Number.isInteger(b.day1) &&
  Math.min(b.day0, b.day1) >= 0 &&
  Math.max(b.day0, b.day1) <= 6 &&
  typeof b.label === "string" &&
  typeof b.category === "string" &&
  b.end > b.start &&
  b.start >= 0 &&
  b.end <= LATEST;

// Resolve the timetable as drawn. Where blocks overlap, the last (topmost) one owns the interval.
function coverage(entries: Entry[]) {
  const cuts = [...new Set(entries.flatMap((e) => [e.start, e.end]))].sort((a, b) => a - b);
  const parts: Slice[] = [];
  let total = 0,
    overlap = 0;
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1],
      end = cuts[i];
    let winner: RoutineBlock | undefined,
      count = 0;
    for (const e of entries) {
      if (e.start <= start && e.end > start) {
        winner = e.block;
        count++;
      }
    }
    if (!winner) continue;
    total += end - start;
    if (count > 1) overlap += end - start;
    const prev = parts[parts.length - 1];
    if (prev && prev.block === winner && prev.end === start) prev.end = end;
    else parts.push({ start, end, block: winner });
  }
  return { total, overlap, parts };
}

function dayReport(r: Routine, date: string, today: string) {
  const planned: Entry[] = [],
    entries: Entry[] = [];
  // A single check applies to the full block. Split only the minutes at the civil day boundary.
  for (const offset of [DAY_MIN, 0]) {
    const day = offset ? addDays(date, -1) : date;
    const weekday = weekdayMon(day);
    const history = new Map(snapshots(r, day).map((b) => [b.id, b]));
    function push(into: Entry[], block: RoutineBlock, done: boolean) {
      if (!usable(block)) return;
      const start = Math.max(0, block.start - offset),
        end = Math.min(DAY_MIN, block.end - offset);
      if (end > start) into.push({ day, block, start, end, done });
    }
    for (const b of r.blocks) {
      if (!usable(b) || weekday < Math.min(b.day0, b.day1) || weekday > Math.max(b.day0, b.day1)) continue;
      const id = loggedId(r, day, b);
      const done = id !== undefined && date <= today;
      const original = id && history.get(id);
      push(planned, b, done);
      push(entries, done && original && usable(original) ? original : b, done);
      if (id) history.delete(id);
    }
    // A completed block may since have been deleted or moved to another weekday.
    for (const block of history.values()) {
      if (date <= today && logged(r, day).includes(block.id)) push(entries, block, true);
    }
  }
  const plan = coverage(planned),
    done = coverage(entries.filter((e) => e.done));
  return {
    date,
    planned: plan.total,
    checked: done.total,
    overlap: plan.overlap,
    slices: { planned: plan.parts, checked: done.parts },
    entries: entries.sort((a, b) => a.start - b.start),
  };
}

export function routineReport(r: Routine, date: string, period: Period, today = todayKey()) {
  const days = periodDates(date, period).map((key) => dayReport(r, key, today));
  const categories = new Map<string, Breakdown>(),
    activities = new Map<string, Breakdown>();
  for (const c of r.categories) {
    categories.set(c.id, { ...c, ...minutes(), days: 0, checkedDays: 0 });
  }
  const periods = ["Midnight – 6 am", "6 am – noon", "Noon – 6 pm", "6 pm – midnight"].map((name) => ({
    name,
    ...minutes(),
  }));
  const due = new Set<string>(),
    completed = new Set<string>();
  let planned = 0,
    checked = 0,
    overlap = 0,
    checkedDays = 0,
    streak = 0,
    longest = 0;
  for (const day of days) {
    planned += day.planned;
    checked += day.checked;
    overlap += day.overlap;
    if (day.checked) {
      checkedDays++;
      longest = Math.max(longest, ++streak);
    } else streak = 0;
    if (day.date <= today)
      for (const e of day.entries) {
        const key = e.day + ":" + e.block.id;
        due.add(key);
        if (e.done) completed.add(key);
      }
    for (const measure of ["planned", "checked"] as const) {
      const seen = new Set<Breakdown>();
      for (const { start, end, block } of day.slices[measure]) {
        const cat = block.category;
        if (!categories.has(cat))
          categories.set(cat, {
            id: cat,
            name: "Uncategorized",
            color: "var(--ink-muted)",
            ...minutes(),
            days: 0,
            checkedDays: 0,
          });
        const category = categories.get(cat)!;
        const name = block.label.trim().replace(/\s+/g, " ") || category.name || "Untitled";
        const key = JSON.stringify([cat, name.toLowerCase()]);
        if (!activities.has(key))
          activities.set(key, { ...category, id: key, name, ...minutes(), days: 0, checkedDays: 0 });
        const activity = activities.get(key)!;
        for (const item of [category, activity]) {
          item[measure] += end - start;
          seen.add(item);
        }
        for (let i = Math.floor(start / 360); i < 4 && i * 360 < end; i++) {
          periods[i][measure] += Math.min(end, (i + 1) * 360) - Math.max(start, i * 360);
        }
      }
      for (const item of seen) item[measure === "planned" ? "days" : "checkedDays"]++;
    }
  }
  const available = days.length * DAY_MIN;
  return {
    days,
    planned,
    checked,
    overlap,
    available,
    unallocated: available - planned,
    categories: [...categories.values()],
    activities: [...activities.values()],
    periods,
    due: due.size,
    completed: completed.size,
    checkedDays,
    longest,
  };
}

export type Report = ReturnType<typeof routineReport>;

export function weeklyCategoryMinutes(r: Routine): Record<string, number> {
  const week = routineReport(r, todayKey(), "week");
  return Object.fromEntries(week.categories.map((c) => [c.id, c.planned]));
}
