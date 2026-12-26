// The weekly Routine: a timetable of the week, Monday to Sunday, in coloured blocks that can span
// several days and hours, with a colour legend underneath. Pure data only.

export type RoutineCategory = { id: string; name: string; color: string };
export type RoutineBlock = {
  id: string;
  /** First and last day, 0 = Monday … 6 = Sunday. */
  day0: number; day1: number;
  /** Minutes after midnight. */
  start: number; end: number;
  label: string;
  category: string;
};
export type Routine = {
  id: string;
  title: string;
  /** The first and last times shown, in minutes after midnight. */
  from: number; to: number;
  /** Rows are this many minutes tall. */
  step: 15 | 30 | 60;
  categories: RoutineCategory[];
  blocks: RoutineBlock[];
  /** Weekly goals in minutes, by category id. */
  targets: Record<string, number>;
  /** The blocks ticked off, by date ("2026-12-01") as block ids. */
  log: Record<string, string[]>;
  /** A copy of each finished block, preserved even when its schedule changes. */
  completed?: Record<string, RoutineBlock[]>;
  /** A desktop notification when a block starts. */
  alerts: boolean;
};

/** Rows may run past midnight into the small hours, up to 4 AM. */
export const LATEST = 28 * 60;
export const DAY_MIN = 24 * 60;
export const WEEK_MIN = 7 * DAY_MIN;
export const newRoutineId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const DEFAULT_CATEGORIES: RoutineCategory[] = [
  { id: "work", name: "Work", color: "#7294c7" },
  { id: "meals", name: "Meals", color: "#70a186" },
  { id: "physical", name: "Physical", color: "#de9c5d" },
  { id: "fun", name: "Fun", color: "#65abb4" },
  { id: "social", name: "Social", color: "#a28acd" },
  { id: "rest", name: "Rest", color: "#c78d97" },
];

export function emptyRoutine(): Routine {
  return { id: "main", title: "My Weekly Routine", from: 0, to: DAY_MIN, step: 30, categories: DEFAULT_CATEGORIES.map(c => ({ ...c })), blocks: [],
    targets: {}, log: {}, alerts: false };
}

/** The routine stretched to the whole day, midnight to midnight. Blocks stay where they are. */
export function fullDay(r: Routine): Routine {
  const end = r.blocks.reduce((latest, b) => Number.isFinite(b.end) ? Math.max(latest, b.end) : latest, r.to);
  return { ...r, from: 0, to: Math.min(LATEST, Math.max(DAY_MIN, end)) };
}

/** Accepts a saved routine, filling in anything missing. */
export function readRoutine(raw: unknown): Routine {
  const base = emptyRoutine();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<Routine>;
  const plain = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  return fullDay({
    id: typeof r.id === "string" && r.id ? r.id : base.id,
    title: typeof r.title === "string" ? r.title : base.title,
    from: 0,
    to: Number.isFinite(r.to) ? r.to! : base.to,
    step: r.step === 15 || r.step === 60 ? r.step : 30,
    categories: Array.isArray(r.categories) && r.categories.length ? r.categories : base.categories,
    blocks: Array.isArray(r.blocks) ? r.blocks.filter(b => b && typeof b.id === "string") : [],
    targets: plain(r.targets) ? r.targets! : {},
    log: plain(r.log) ? r.log! : {},
    ...(plain(r.completed) ? { completed: r.completed } : {}),
    alerts: r.alerts === true,
  });
}

/** The rows of the timetable, as start times. */
export function rows(r: Pick<Routine, "from" | "to" | "step">): number[] {
  const out: number[] = [];
  for (let t = r.from; t < r.to; t += r.step) out.push(t);
  return out;
}

/** "7:30 AM", the way a printed timetable labels its rows. */
export function timeLabel(minutes: number, hour24 = false): string {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  if (hour24) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Keeps a block on the grid and at least one row tall. */
export function fitBlock(b: RoutineBlock, r: Pick<Routine, "from" | "to" | "step">): RoutineBlock {
  const snap = (t: number) => Math.round((t - r.from) / r.step) * r.step + r.from;
  let start = Math.min(Math.max(snap(b.start), r.from), r.to - r.step);
  let end = Math.min(Math.max(snap(b.end), start + r.step), r.to);
  if (end <= start) end = start + r.step;
  const day0 = Math.max(0, Math.min(6, Math.min(b.day0, b.day1))), day1 = Math.max(0, Math.min(6, Math.max(b.day0, b.day1)));
  if (start < r.from) start = r.from;
  return { ...b, day0, day1, start, end };
}

// ---------- Dragging on the grid ----------

/** A block's place on the grid: first and last day column, first row and the row it ends before. */
export type GridBox = { d0: number; d1: number; r0: number; r1: number };
/** make = drag across empty squares, move = drag a block, n/s/w/e = pull one of its edges. */
export type DragMode = "make" | "move" | "n" | "s" | "w" | "e";
/** A point on the grid in cell units: col 0–7 across the days, row 0–rows down the times. */
export type GridPoint = { col: number; row: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where a block sits on the grid, kept inside it and at least one row tall. */
export function blockBox(b: RoutineBlock, r: Pick<Routine, "from" | "to" | "step">): GridBox {
  const n = rows(r).length;
  const r0 = clamp(Math.round((b.start - r.from) / r.step), 0, n - 1);
  return { d0: clamp(Math.min(b.day0, b.day1), 0, 6), d1: clamp(Math.max(b.day0, b.day1), 0, 6), r0, r1: clamp(Math.round((b.end - r.from) / r.step), r0 + 1, n) };
}

/** The days and times a grid place stands for. */
export function boxTimes(x: GridBox, r: Pick<Routine, "from" | "to" | "step">) {
  return { day0: x.d0, day1: x.d1, start: r.from + x.r0 * r.step, end: Math.min(r.to, r.from + x.r1 * r.step) };
}

/**
 * Where a block lands while it is dragged. `origin` is the block's place when the drag began (for
 * "make", the square that was pressed); `from` and `now` are the pointer at the start and now.
 * Moving keeps the block's size and keeps it whole on the grid; pulling an edge never lets the block
 * turn inside out.
 */
export function dragBox(mode: DragMode, origin: GridBox, from: GridPoint, now: GridPoint, rowCount: number): GridBox {
  const o = origin;
  switch (mode) {
    case "make": {
      const c = clamp(Math.floor(now.col), 0, 6), row = clamp(Math.floor(now.row), 0, rowCount - 1);
      return { d0: Math.min(o.d0, c), d1: Math.max(o.d0, c), r0: Math.min(o.r0, row), r1: Math.max(o.r0, row) + 1 };
    }
    case "move": {
      const days = o.d1 - o.d0, tall = o.r1 - o.r0;
      const d0 = clamp(o.d0 + Math.round(now.col - from.col), 0, 6 - days);
      const r0 = clamp(o.r0 + Math.round(now.row - from.row), 0, rowCount - tall);
      return { d0, d1: d0 + days, r0, r1: r0 + tall };
    }
    case "n": return { ...o, r0: clamp(Math.round(now.row), 0, o.r1 - 1) };
    case "s": return { ...o, r1: clamp(Math.round(now.row), o.r0 + 1, rowCount) };
    case "w": return { ...o, d0: clamp(Math.floor(now.col), 0, o.d1) };
    case "e": return { ...o, d1: clamp(Math.floor(now.col), o.d0, 6) };
  }
}

/** A filled-in example week, in the spirit of a printed family schedule. */
export function exampleBlocks(): RoutineBlock[] {
  const id = (() => { let n = 0; return () => `ex-${++n}`; })();
  const b = (day0: number, day1: number, start: string, end: string, label: string, category: string): RoutineBlock => {
    const t = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
    return { id: id(), day0, day1, start: t(start), end: t(end), label, category };
  };
  return [
    b(0, 4, "7:30", "8:00", "Wake up, get ready", "work"),
    b(0, 4, "8:00", "8:30", "Commute", "work"),
    b(0, 4, "8:30", "12:00", "Work", "work"),
    b(5, 6, "7:30", "8:30", "Sleep in", "rest"),
    b(5, 6, "8:30", "9:00", "Wake up", "work"),
    b(5, 5, "9:00", "10:30", "Laundry, clean house", "work"),
    b(5, 5, "10:30", "12:00", "Fix things around the house", "work"),
    b(6, 6, "9:00", "10:00", "Personal finance", "work"),
    b(6, 6, "10:00", "12:00", "Relax and read", "fun"),
    ...[0, 1, 2, 3, 4, 5, 6].map(d => b(d, d, "12:00", "13:00", "Lunch", "meals")),
    b(0, 4, "13:00", "17:00", "Work", "work"),
    b(5, 5, "13:00", "16:00", "Adventure time", "physical"),
    b(6, 6, "13:00", "16:30", "Hang out with family or friends", "social"),
    b(0, 4, "17:00", "17:30", "Commute", "work"),
    ...[0, 1, 2, 3, 4].map(d => b(d, d, "17:30", "19:00", "Dinner", "meals")),
    b(5, 6, "16:30", "17:30", "Dinner", "meals"),
    b(0, 0, "19:00", "20:00", "Dishes and cleaning", "work"),
    b(1, 1, "19:00", "20:00", "Grocery shopping", "work"),
    b(2, 2, "19:00", "20:00", "Run errands", "work"),
    b(3, 3, "19:00", "20:00", "Online chores", "work"),
    b(4, 4, "19:00", "20:00", "Work around house", "work"),
    b(5, 5, "17:30", "20:00", "Yardwork", "work"),
    b(6, 6, "17:30", "18:30", "Relax outside", "fun"),
    b(6, 6, "18:30", "20:00", "Work around house", "work"),
    ...[0, 1, 2, 3, 4, 5, 6].map(d => b(d, d, "20:00", "22:00", d % 2 ? "Netflix and relax" : "Games, Netflix", "fun")),
  ];
}

/** One block per day, so every day can be changed by itself. The first day keeps the block's id. */
export function explodeDays(blocks: readonly RoutineBlock[]): RoutineBlock[] {
  const used = new Set(blocks.map(b => b.id));
  return blocks.flatMap(b => {
    const lo = Math.min(b.day0, b.day1), hi = Math.max(b.day0, b.day1);
    if (lo === hi) return [b];
    return Array.from({ length: hi - lo + 1 }, (_, i) => {
      const day = lo + i;
      let id = i ? `${b.id}~${day}` : b.id;
      while (i && used.has(id)) id += "x";
      used.add(id);
      return { ...b, id, day0: day, day1: day };
    });
  });
}

/** The matching block on another day: same times, words and category. */
export function twinOn(blocks: readonly RoutineBlock[], b: RoutineBlock, day: number): RoutineBlock | undefined {
  return blocks.find(x => x.day0 === day && x.day1 === day && x.start === b.start && x.end === b.end && x.label === b.label && x.category === b.category);
}

/** Resolve in drawing order, so an older save has the same visible schedule it
 * had before. Work in minutes, independent of the editor's current row size.
 * Each day also needs the previous day's spill and the next day's early hours. */
export function resolveRoutineBlocks(blocks: readonly RoutineBlock[], erase: readonly RoutineBlock[] = []): RoutineBlock[] {
  const days = explodeDays(blocks);
  const cuts = Array.from({ length: 7 }, () => [] as { start: number; end: number; index: number }[]);
  const covered = erase.length ? days.concat(explodeDays(erase)) : days;
  covered.forEach(({ day0, start, end }, index) => {
    if (end <= start || !cuts[day0]) return;
    cuts[day0].push({ start, end, index });
    if (end > DAY_MIN) cuts[(day0 + 1) % 7].push({ start: start - DAY_MIN, end: end - DAY_MIN, index });
    if (start < LATEST - DAY_MIN) cuts[(day0 + 6) % 7].push({ start: start + DAY_MIN, end: end + DAY_MIN, index });
  });
  for (const list of cuts) list.sort((a, b) => a.start - b.start);

  const used = new Set(days.map(b => b.id));
  const out: RoutineBlock[] = [];
  days.forEach((b, i) => {
    if (!cuts[b.day0] || b.end <= b.start) return;
    let cursor = b.start;
    const first = out.length;
    function keep(end: number) {
      if (end <= cursor) return;
      if (cursor === b.start && end === b.end) { out.push(b); return; }
      // Preserve the first surviving piece's identity. Stable suffixes keep
      // the others selectable across previews, undo and reloading old saves.
      let id = b.id;
      if (out.length > first) {
        id += `@${cursor}`;
        while (used.has(id)) id += "x";
        used.add(id);
      }
      out.push({ ...b, id, start: cursor, end });
    }
    for (const cut of cuts[b.day0]) {
      if (cut.start >= b.end || cursor >= b.end) break;
      if (cut.index <= i || cut.end <= cursor) continue;
      keep(cut.start);
      cursor = cut.end;
    }
    keep(b.end);
  });
  return out;
}

/** Moving or resizing gives the edited block priority even if it was created first. */
export function placeRoutineBlock(blocks: readonly RoutineBlock[], block: RoutineBlock): RoutineBlock[] {
  return resolveRoutineBlocks([...blocks.filter(b => b.id !== block.id), block]);
}

/** Copies a one-day block to another day, making room for its exact time range. */
export function copyToDay(blocks: readonly RoutineBlock[], id: string, day: number, makeId: () => string): RoutineBlock[] {
  const b = blocks.find(x => x.id === id);
  if (!b || b.day0 === day) return [...blocks];
  return placeRoutineBlock(blocks, { ...b, id: makeId(), day0: day, day1: day });
}

// ---------- Where the week is now ----------

/** One day's piece of a block, in minutes from Monday 00:00. Night rows past midnight run into the next day. */
export type Slot = { block: RoutineBlock; day: number; a: number; b: number };

export function slots(r: Pick<Routine, "blocks">): Slot[] {
  const out: Slot[] = [];
  for (const block of r.blocks) {
    for (let day = Math.min(block.day0, block.day1); day <= Math.max(block.day0, block.day1); day++) {
      if (block.end > block.start) out.push({ block, day, a: day * DAY_MIN + block.start, b: day * DAY_MIN + block.end });
    }
  }
  return out;
}

/** Minutes from Monday 00:00 for a moment. */
export function weekMinute(date: Date): number {
  return ((date.getDay() + 6) % 7) * DAY_MIN + date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** The block happening now, with the minutes it has left. The block drawn on top wins. */
export function slotAt(r: Pick<Routine, "blocks">, t: number): { slot: Slot; left: number } | null {
  let found: { slot: Slot; left: number } | null = null;
  for (const s of slots(r)) {
    for (const tt of [t, t + WEEK_MIN]) if (s.a <= tt && tt < s.b) found = { slot: s, left: s.b - tt };
  }
  return found;
}

/** The next block to start after this moment, wrapping round the week. */
export function nextSlot(r: Pick<Routine, "blocks">, t: number): { slot: Slot; wait: number } | null {
  let best: { slot: Slot; wait: number } | null = null;
  for (const s of slots(r)) {
    const wait = (((s.a - t) % WEEK_MIN) + WEEK_MIN) % WEEK_MIN;
    if (wait === 0 || (s.a <= t && t < s.b)) continue;
    if (!best || wait <= best.wait) best = { slot: s, wait };
  }
  return best;
}

// ---------- Where the week goes ----------

/** Planned minutes a week, by category id. */
export function categoryMinutes(r: Pick<Routine, "blocks">): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of slots(r)) out[s.block.category] = (out[s.block.category] ?? 0) + (s.b - s.a);
  return out;
}

/** Minutes of the week's 168 hours that no block covers. */
export function unplannedMinutes(r: Pick<Routine, "blocks">): number {
  const parts: [number, number][] = [];
  for (const s of slots(r)) {
    if (s.b <= WEEK_MIN) parts.push([s.a, s.b]);
    else { parts.push([s.a, WEEK_MIN]); parts.push([0, s.b - WEEK_MIN]); }
  }
  parts.sort((x, y) => x[0] - y[0]);
  let covered = 0, end = -1;
  for (const [a, b] of parts) {
    if (a >= end) { covered += b - a; end = b; } else if (b > end) { covered += b - end; end = b; }
  }
  return Math.max(0, WEEK_MIN - covered);
}

/** Planned and ticked-off minutes for one weekday, given the block ids ticked that day. */
export function dayScore(r: Pick<Routine, "blocks">, weekday: number, done: readonly string[]): { planned: number; done: number } {
  let planned = 0, got = 0;
  for (const s of slots(r)) {
    if (s.day !== weekday) continue;
    planned += s.b - s.a;
    if (done.includes(s.block.id)) got += s.b - s.a;
  }
  return { planned, done: got };
}

/** Planned and ticked-off minutes by category over a week. `days[i]` holds the ids ticked on weekday i. */
export function weekProgress(r: Pick<Routine, "blocks">, days: readonly (readonly string[])[]): Record<string, { planned: number; done: number }> {
  const out: Record<string, { planned: number; done: number }> = {};
  for (const s of slots(r)) {
    const row = out[s.block.category] ??= { planned: 0, done: 0 };
    row.planned += s.b - s.a;
    if (days[s.day]?.includes(s.block.id)) row.done += s.b - s.a;
  }
  return out;
}

// ---------- Painting squares ----------

export const cellKey = (day: number, row: number) => `${day},${row}`;

export function boxCells(x: GridBox): string[] {
  const out: string[] = [];
  for (let d = x.d0; d <= x.d1; d++) for (let r = x.r0; r < x.r1; r++) out.push(cellKey(d, r));
  return out;
}

/** Turns a set of squares into few rectangles: runs down each day, joined across days when they match. */
export function cellsToBoxes(cells: Iterable<string>): GridBox[] {
  const byDay = new Map<number, number[]>();
  for (const c of cells) {
    const [d, r] = c.split(",").map(Number);
    if (!Number.isFinite(d) || !Number.isFinite(r)) continue;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(r);
  }
  const runs: GridBox[] = [];
  for (const [d, list] of byDay) {
    const sorted = [...new Set(list)].sort((a, b) => a - b);
    let start = sorted[0], prev = sorted[0];
    for (const r of [...sorted.slice(1), Infinity]) {
      if (r === prev + 1) { prev = r; continue; }
      runs.push({ d0: d, d1: d, r0: start, r1: prev + 1 });
      start = prev = r;
    }
  }
  runs.sort((a, b) => a.r0 - b.r0 || a.r1 - b.r1 || a.d0 - b.d0);
  const out: GridBox[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && last.r0 === run.r0 && last.r1 === run.r1 && last.d1 + 1 === run.d0) last.d1 = run.d0;
    else out.push({ ...run });
  }
  return out;
}

/**
 * Paints squares with a category, or rubs them out when category is null. Blocks under the brush
 * lose those squares (splitting if they must); untouched blocks keep their exact times.
 */
export function paintCells(r: Routine, cells: ReadonlySet<string>, category: string | null, makeId: () => string): RoutineBlock[] {
  const strokes = cellsToBoxes(cells).map(x => ({
    id: makeId(), ...boxTimes(x, r), label: "", category: category ?? "",
  }));
  return category === null
    ? resolveRoutineBlocks(r.blocks, strokes)
    : resolveRoutineBlocks([...r.blocks, ...strokes]);
}

// ---------- Ready-made weeks ----------

type Maker = (day0: number, day1: number, start: string, end: string, label: string, category: string) => RoutineBlock;
function maker(): Maker {
  let n = 0;
  const t = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  return (day0, day1, start, end, label, category) => ({ id: `s${Date.now().toString(36)}-${++n}`, day0, day1, start: t(start), end: t(end), label, category });
}
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export type Starter = { id: string; name: string; blurb: string; build: () => Pick<Routine, "from" | "to" | "step" | "blocks"> };

export const STARTERS: Starter[] = [
  { id: "office", name: "Office week", blurb: "Workdays, shared meals and weekend plans.",
    build: () => ({ from: 0, to: DAY_MIN, step: 30, blocks: exampleBlocks() }) },
  { id: "student", name: "Student week", blurb: "Classes, study blocks, sport and a night off.",
    build: () => {
      const b = maker();
      return { from: 0, to: DAY_MIN, step: 30, blocks: [
        b(0, 4, "7:00", "7:30", "Wake up", "rest"),
        b(0, 4, "7:30", "8:00", "Breakfast", "meals"),
        b(0, 4, "8:00", "12:00", "Classes", "work"),
        ...ALL_DAYS.map(d => b(d, d, "12:00", "13:00", "Lunch", "meals")),
        b(0, 4, "13:00", "15:00", "Classes", "work"),
        b(0, 4, "15:00", "16:30", "Study", "work"),
        ...[0, 2, 4].map(d => b(d, d, "16:30", "18:00", "Sport", "physical")),
        ...[1, 3].map(d => b(d, d, "16:30", "18:00", "Clubs", "social")),
        ...ALL_DAYS.map(d => b(d, d, "18:00", "19:00", "Dinner", "meals")),
        b(0, 3, "19:00", "21:00", "Homework", "work"),
        b(0, 3, "21:00", "23:00", "Free time", "fun"),
        b(4, 4, "19:00", "23:00", "Friends", "social"),
        b(5, 6, "7:00", "9:00", "Sleep in", "rest"),
        b(5, 6, "9:00", "10:00", "Brunch", "meals"),
        b(5, 5, "10:00", "12:00", "Sport", "physical"),
        b(6, 6, "10:00", "12:00", "Review the week", "work"),
        b(5, 6, "13:00", "18:00", "Out and about", "social"),
        b(5, 6, "19:00", "23:00", "Games, films", "fun"),
      ] };
    } },
  { id: "deep", name: "Deep work week", blurb: "Hard thinking in the morning, shallow work after lunch.",
    build: () => {
      const b = maker();
      return { from: 0, to: DAY_MIN, step: 30, blocks: [
        b(0, 4, "6:30", "7:00", "Wake, water, walk", "physical"),
        b(0, 4, "7:00", "7:30", "Breakfast", "meals"),
        b(0, 4, "7:30", "10:30", "Deep work", "work"),
        b(0, 4, "10:30", "11:00", "Walk", "physical"),
        b(0, 4, "11:00", "12:30", "Email, meetings", "work"),
        ...ALL_DAYS.map(d => b(d, d, "12:30", "13:30", "Lunch", "meals")),
        b(0, 4, "13:30", "15:30", "Deep work II", "work"),
        b(0, 4, "15:30", "17:00", "Admin, calls", "work"),
        b(0, 4, "17:00", "18:00", "Exercise", "physical"),
        ...ALL_DAYS.map(d => b(d, d, "18:00", "19:00", "Dinner", "meals")),
        b(0, 6, "19:00", "21:00", "Read, hobbies", "fun"),
        b(0, 6, "21:00", "22:00", "Wind down", "rest"),
        b(5, 6, "6:30", "8:30", "Slow morning", "rest"),
        b(5, 6, "8:30", "9:00", "Breakfast", "meals"),
        b(5, 5, "9:00", "12:30", "Long run, outdoors", "physical"),
        b(6, 6, "9:00", "10:00", "Plan the week", "work"),
        b(6, 6, "10:00", "12:30", "Free morning", "fun"),
        b(5, 6, "13:30", "18:00", "Friends and family", "social"),
      ] };
    } },
  { id: "night", name: "Night shift", blurb: "Evening shifts with time to unwind after midnight.",
    build: () => {
      const b = maker();
      return { from: 0, to: LATEST, step: 30, blocks: [
        b(0, 6, "12:00", "13:00", "Wake, breakfast", "meals"),
        b(0, 4, "13:00", "15:00", "Errands", "work"),
        b(0, 4, "15:00", "16:00", "Gym", "physical"),
        b(0, 4, "16:00", "17:00", "Dinner", "meals"),
        b(0, 4, "17:00", "17:30", "Commute", "work"),
        b(0, 4, "17:30", "21:30", "Night shift", "work"),
        b(0, 4, "21:30", "22:00", "Meal break", "meals"),
        b(0, 4, "22:00", "26:00", "Night shift", "work"),
        b(0, 4, "26:00", "26:30", "Commute", "work"),
        b(0, 4, "26:30", "28:00", "Wind down", "rest"),
        b(5, 6, "13:00", "18:00", "Friends, family", "social"),
        b(5, 6, "18:00", "19:00", "Dinner", "meals"),
        b(5, 5, "19:00", "28:00", "Night out", "fun"),
        b(6, 6, "19:00", "28:00", "Films, rest", "rest"),
      ] };
    } },
];
