// The calendar's data and date arithmetic. Pure functions only, so they can be tested without a window.
// Dates are plain "YYYY-MM-DD" keys and times are minutes after midnight, which keeps
// events stable across time zones and daylight-saving changes.
import { readAgenda, type AgendaState } from "./agendaModel.ts";
import { newRoutineId, readRoutine, type Routine } from "./routineModel.ts";

export type Repeat = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
export type ColorId = "amber" | "violet" | "sky" | "sage" | "rose" | "slate" | "gold";

export const COLORS: { id: ColorId; name: string }[] = [
  { id: "amber", name: "Amber" }, { id: "violet", name: "Violet" }, { id: "sky", name: "Sky" },
  { id: "sage", name: "Sage" }, { id: "rose", name: "Rose" }, { id: "gold", name: "Gold" }, { id: "slate", name: "Slate" },
];

export type CalendarList = { id: string; name: string; color: ColorId; hidden?: boolean };

export type CalEvent = {
  id: string;
  title: string;
  /** First day. */
  date: string;
  /** Last day for events that run over several days; same as date otherwise. */
  endDate: string;
  allDay: boolean;
  /** Minutes after midnight; null for all-day events. */
  start: number | null;
  end: number | null;
  calendarId: string;
  /** Inherit the calendar colour unless the event has its own. */
  color?: ColorId;
  /** A dated task has a single due time, never a duration. Older entries are events. */
  kind?: "reminder";
  notes: string;
  location: string;
  repeat: Repeat;
  /** Last day a repeating event may occur on. */
  repeatUntil: string | null;
  /** Minutes before the start to remind; null for no reminder. */
  remind: number | null;
  /** For one-off events. */
  done: boolean;
  /** For repeating events: the occurrences marked done. */
  doneDates: string[];
  /** For repeating events: occurrences that were removed. */
  skipDates: string[];
  createdAt: string;
  updatedAt: string;
};

export type WeatherPlace = { name: string; country?: string; lat: number; lon: number };
export type CalendarPrefs = {
  weekStart: 0 | 1; hour24: boolean; weekNumbers: boolean; showDone: boolean; density: "compact" | "grid";
  /** Where the weather comes from; null until the person picks a place. */
  weather: WeatherPlace | null; fahrenheit: boolean;
  /** Whether the background follows the weather. */
  sky: boolean;
  /** The weather sky behind the calendar is off until it is switched on. */
  skyOn?: boolean;
};
export const DEFAULT_PREFS: CalendarPrefs = { weekStart: 1, hour24: false, weekNumbers: false, showDone: true, density: "grid", weather: null, fahrenheit: false, sky: true };

export type CalendarDocument = { version: 1; calendars: CalendarList[]; events: CalEvent[]; prefs: CalendarPrefs;
  agenda: AgendaState;
  /** The weekly Routine timetable in use. */
  routine?: Routine;
  /** Other routines kept for switching to (a holiday week, an exam week). */
  routineShelf?: Routine[] };

export function emptyCalendar(): CalendarDocument {
  return {
    version: 1,
    calendars: [
      { id: "personal", name: "Personal", color: "amber" },
      { id: "work", name: "Work", color: "sky" },
      { id: "habits", name: "Habits", color: "violet" },
    ],
    events: [], agenda: readAgenda(null),
    prefs: { ...DEFAULT_PREFS },
  };
}

/** Accepts a stored document, filling in anything an older version did not save. */
export function readCalendar(raw: unknown): CalendarDocument {
  const base = emptyCalendar();
  if (!raw || typeof raw !== "object") return base;
  const doc = raw as Partial<CalendarDocument>;
  const calendars = Array.isArray(doc.calendars) && doc.calendars.length ? doc.calendars : base.calendars;
  const events = Array.isArray(doc.events) ? doc.events.filter(e => e && typeof e.id === "string" && isKey(e.date)).map(e => ({
    ...e, color: COLORS.some(c => c.id === e.color) ? e.color : undefined,
    endDate: isKey(e.endDate) && e.endDate >= e.date ? e.endDate : e.date,
    doneDates: e.doneDates ?? [], skipDates: e.skipDates ?? [], notes: e.notes ?? "", location: e.location ?? "",
    repeat: e.repeat ?? "none", repeatUntil: e.repeatUntil ?? null, remind: e.remind ?? null,
  })) : [];
  return { version: 1, calendars, events, agenda: doc.agenda ? readAgenda(doc.agenda) : base.agenda, prefs: { ...DEFAULT_PREFS, ...(doc.prefs ?? {}) }, ...readRoutines(doc) };
}

function readRoutines(doc: Partial<CalendarDocument>): { routine: Routine; routineShelf: Routine[] } {
  const routine = readRoutine(doc.routine);
  const seen = new Set([routine.id]);
  const routineShelf = (Array.isArray(doc.routineShelf) ? doc.routineShelf : []).map(readRoutine).map(r => {
    const id = seen.has(r.id) ? newRoutineId() : r.id;
    seen.add(id);
    return { ...r, id };
  });
  return { routine, routineShelf };
}

// ---------- Dates ----------

const KEY = /^\d{4}-\d{2}-\d{2}$/;
export const isKey = (value: unknown): value is string => typeof value === "string" && KEY.test(value);
const pad = (n: number) => String(n).padStart(2, "0");

export function toKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** Noon, so adding days never lands on the wrong side of a daylight-saving change. */
export function fromKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
export function todayKey(now = new Date()): string { return toKey(now); }
export function addDays(key: string, days: number): string {
  const d = fromKey(key); d.setDate(d.getDate() + days); return toKey(d);
}
export function addMonths(key: string, months: number): string {
  const d = fromKey(key);
  const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, daysInMonth(d.getFullYear(), d.getMonth())));
  return toKey(d);
}
export function daysInMonth(year: number, month: number): number { return new Date(year, month + 1, 0).getDate(); }
export function daysBetween(from: string, to: string): number {
  return Math.round((fromKey(to).getTime() - fromKey(from).getTime()) / 86_400_000);
}
/** 0 for Monday through 6 for Sunday. */
export function weekdayMon(key: string): number { return (fromKey(key).getDay() + 6) % 7; }
export function isWeekend(key: string): boolean { return weekdayMon(key) >= 5; }

export function startOfWeek(key: string, weekStart: 0 | 1): string {
  const day = fromKey(key).getDay();
  return addDays(key, -((day - weekStart + 7) % 7));
}
export function weekDays(key: string, weekStart: 0 | 1): string[] {
  const first = startOfWeek(key, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}
/** Six full weeks around the month, like a wall calendar. */
export function monthGrid(year: number, month: number, weekStart: 0 | 1): string[] {
  const first = startOfWeek(toKey(new Date(year, month, 1, 12)), weekStart);
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}
export function isoWeek(key: string): number {
  const d = fromKey(key);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const firstThursday = new Date(d.getFullYear(), 0, 4, 12);
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
}

// ---------- Occurrences ----------

export type Occurrence = {
  event: CalEvent;
  /** The day this piece is shown on. */
  date: string;
  /** The day this occurrence began (differs from date on later days of a multi-day event). */
  startDate: string;
  key: string;
  done: boolean;
  first: boolean;
  last: boolean;
};

const lengthOf = (e: CalEvent) => Math.max(0, daysBetween(e.date, e.endDate));

/** Whether an occurrence of the event starts on this day. */
export function startsOn(event: CalEvent, day: string): boolean {
  if (day < event.date) return false;
  if (event.repeatUntil && day > event.repeatUntil) return false;
  if (event.skipDates.includes(day)) return false;
  const a = fromKey(event.date), b = fromKey(day);
  switch (event.repeat) {
    case "none": return day === event.date;
    case "daily": return true;
    case "weekdays": return !isWeekend(day);
    case "weekly": return daysBetween(event.date, day) % 7 === 0;
    case "monthly": {
      if (b.getDate() === a.getDate()) return true;
      // An event on the 31st falls on the last day of shorter months.
      return a.getDate() > b.getDate() && b.getDate() === daysInMonth(b.getFullYear(), b.getMonth()) && a.getDate() > daysInMonth(b.getFullYear(), b.getMonth());
    }
    case "yearly": return a.getMonth() === b.getMonth() && (a.getDate() === b.getDate() ||
      (a.getDate() === 29 && a.getMonth() === 1 && b.getDate() === 28 && daysInMonth(b.getFullYear(), 1) === 28));
  }
}

export function occurrenceDone(event: CalEvent, startDate: string): boolean {
  return event.repeat === "none" ? event.done : event.doneDates.includes(startDate);
}

const byTime = (a: Occurrence, b: Occurrence) =>
  Number(b.event.allDay) - Number(a.event.allDay) ||
  lengthOf(b.event) - lengthOf(a.event) ||
  (a.event.start ?? 0) - (b.event.start ?? 0) ||
  a.event.title.localeCompare(b.event.title);

/** Every piece of every event between two days (inclusive), by day. */
export function occurrencesBetween(events: CalEvent[], from: string, to: string): Map<string, Occurrence[]> {
  const days = new Map<string, Occurrence[]>();
  for (let day = from; day <= to; day = addDays(day, 1)) days.set(day, []);
  for (const event of events) {
    const span = lengthOf(event);
    // Look back far enough to catch multi-day occurrences that began before the range.
    for (let day = addDays(from, -span); day <= to; day = addDays(day, 1)) {
      if (!startsOn(event, day)) continue;
      const done = occurrenceDone(event, day);
      for (let i = 0; i <= span; i++) {
        const shown = addDays(day, i);
        const list = days.get(shown);
        if (list) list.push({ event, date: shown, startDate: day, key: `${event.id}@${day}#${i}`, done, first: i === 0, last: i === span });
      }
      if (event.repeat === "none") break;
    }
  }
  for (const list of days.values()) list.sort(byTime);
  return days;
}

// ---------- Day layout ----------

export type Placed = { occ: Occurrence; top: number; bottom: number; column: number; columns: number };

/** Side-by-side columns for timed events that overlap, like a paper planner. */
export function layoutDay(occs: Occurrence[]): Placed[] {
  const timed = occs.filter(o => o.event.kind !== "reminder" && !o.event.allDay && o.event.start !== null)
    .map(o => ({ occ: o, top: o.event.start!, bottom: Math.min(1440, Math.max(o.event.start! + 15, o.event.end ?? o.event.start! + 60)) }))
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const placed: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -1;
  const close = () => {
    const columns = Math.max(1, ...cluster.map(p => p.column + 1));
    for (const p of cluster) p.columns = columns;
    cluster = [];
  };
  for (const item of timed) {
    if (item.top >= clusterEnd) { close(); clusterEnd = -1; }
    const used = new Set(cluster.filter(p => p.bottom > item.top).map(p => p.column));
    let column = 0;
    while (used.has(column)) column++;
    const p: Placed = { ...item, column, columns: 1 };
    cluster.push(p); placed.push(p);
    clusterEnd = Math.max(clusterEnd, item.bottom);
  }
  close();
  return placed;
}

// ---------- Text ----------

export function formatTime(minutes: number, hour24: boolean): string {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  if (hour24) return `${pad(h)}:${pad(m)}`;
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${pad(m)}${suffix}` : `${h12}${suffix}`;
}
export function formatRange(event: CalEvent, hour24: boolean): string {
  if (event.allDay || event.start === null) return event.kind === "reminder" ? "Any time" : "All day";
  if (event.kind === "reminder") return formatTime(event.start, hour24);
  return event.end !== null && event.end !== event.start
    ? `${formatTime(event.start, hour24)} – ${formatTime(event.end, hour24)}`
    : formatTime(event.start, hour24);
}
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// ---------- Quick add ----------

export type QuickDraft = { title: string; date: string; endDate: string; allDay: boolean; start: number | null; end: number | null; repeat: Repeat };

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?`;
const MONTH_WORD = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*`;

function toMinutes(h: string, m: string | undefined, suffix: string | undefined, fallback?: string): number | null {
  let hour = Number(h);
  const minute = m ? Number(m) : 0;
  const s = (suffix ?? fallback ?? "").toLowerCase();
  if (hour > 24 || minute > 59) return null;
  if (s.startsWith("p") && hour < 12) hour += 12;
  if (s.startsWith("a") && hour === 12) hour = 0;
  return Math.min(hour * 60 + minute, 24 * 60 - 1);
}

/**
 * Reads a short sentence such as "Lunch with Mia tomorrow 1pm" or "Gym every monday 7-8am"
 * into an event. Words it understands are removed from the title.
 */
export function parseQuickAdd(text: string, today: string): QuickDraft {
  let rest = ` ${text.trim()} `;
  let date = today, start: number | null = null, end: number | null = null, repeat: Repeat = "none";
  const take = (pattern: RegExp): RegExpMatchArray | null => {
    const match = rest.match(pattern);
    if (match) rest = rest.replace(match[0], " ");
    return match;
  };

  const every = take(/\s(?:every|each)\s+(day|weekday|week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/i)
    ?? take(/\s(daily|weekly|monthly|yearly|weekdays)\b/i);
  if (every) {
    const word = every[1].toLowerCase();
    repeat = word === "day" || word === "daily" ? "daily" : word.startsWith("weekday") ? "weekdays"
      : word === "month" || word === "monthly" ? "monthly" : word === "year" || word === "yearly" ? "yearly" : "weekly";
    const dow = DAYS.indexOf(word);
    if (dow >= 0) date = addDays(today, (dow - fromKey(today).getDay() + 7) % 7);
  }

  const range = take(new RegExp(String.raw`\s(?:at\s+|from\s+)?${TIME}\s*(?:-|–|to)\s*${TIME}(?=\s)`, "i"));
  if (range) {
    end = toMinutes(range[4], range[5], range[6]);
    start = toMinutes(range[1], range[2], range[3], range[6] && Number(range[1]) <= Number(range[4]) ? range[6] : undefined);
  } else {
    const single = take(new RegExp(String.raw`\s(?:at\s+)?(\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm|a|p))(?=\s)`, "i"))
      ?? take(/\s(?:at)\s+(\d{1,2})(?=\s)/i);
    if (single) {
      const m = single[1].match(new RegExp(TIME, "i"))!;
      start = toMinutes(m[1], m[2], m[3]);
      if (start !== null && !m[3] && !m[2] && Number(m[1]) < 8) start += 12 * 60; // "at 3" means the afternoon
      if (start !== null) end = Math.min(start + 60, 24 * 60);
    }
  }
  if (start === null) end = null;
  else if (end === 0 && start > 0) end = 1440;

  if (take(/\s(today|tonight)\b/i)) date = today;
  else if (take(/\s(tomorrow|tmrw|tmr)\b/i)) date = addDays(today, 1);
  else {
    const inDays = take(/\sin\s+(\d{1,3})\s+(day|week)s?\b/i);
    const weekday = !inDays && take(/\s(?:on\s+)?(next\s+)?(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\b/i);
    const named = !inDays && !weekday && (take(new RegExp(String.raw`\s(?:on\s+)?${MONTH_WORD}\s+(\d{1,2})(?:st|nd|rd|th)?\b`, "i"))
      ?? take(new RegExp(String.raw`\s(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH_WORD}\b`, "i")));
    if (inDays) date = addDays(today, Number(inDays[1]) * (inDays[2].toLowerCase() === "week" ? 7 : 1));
    else if (weekday) {
      const dow = DAYS.findIndex(d => d.startsWith(weekday[2].toLowerCase().slice(0, 3)));
      const ahead = (dow - fromKey(today).getDay() + 7) % 7;
      date = addDays(today, weekday[1] ? ahead || 7 : ahead);
    } else if (named) {
      const monthFirst = /^[a-z]/i.test(named[1]);
      const word = (monthFirst ? named[1] : named[2]).toLowerCase().slice(0, 3);
      const day = Number(monthFirst ? named[2] : named[1]);
      const month = MONTHS.findIndex(m => m.toLowerCase().startsWith(word));
      const t = fromKey(today);
      let candidate = new Date(t.getFullYear(), month, Math.min(day, daysInMonth(t.getFullYear(), month)), 12);
      if (toKey(candidate) < today) candidate = new Date(t.getFullYear() + 1, month, Math.min(day, daysInMonth(t.getFullYear() + 1, month)), 12);
      date = toKey(candidate);
    }
  }

  const title = rest.replace(/\s+(on|at)\s*$/i, " ").replace(/\s+/g, " ").trim();
  return { title: title || "New event", date, endDate: date, allDay: start === null, start, end, repeat };
}

export function matchesSearch(event: CalEvent, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [event.title, event.notes, event.location].some(s => s.toLocaleLowerCase().includes(q));
}

/** The next start of each event from a day onwards, for search results. */
export function nextStart(event: CalEvent, from: string, horizonDays = 400): string | null {
  if (event.repeat === "none") return event.date;
  for (let i = 0, day = from < event.date ? event.date : from; i < horizonDays; i++, day = addDays(day, 1)) {
    if (startsOn(event, day)) return day;
  }
  return null;
}
