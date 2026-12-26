// What your phone gets to see: calendar days around today, the routine in use, focus minutes
// and the weather place. Notes, spaces and files are never included.
import { addDays, occurrencesBetween, todayKey, type CalendarDocument, type ColorId } from "../calendar/calendarModel.ts";

const HEX: Record<ColorId, string> = {
  amber: "#eaa66d", violet: "#b59de8", sky: "#7fbbe8", sage: "#95c9a2", rose: "#ec9cab", gold: "#e5cb6e", slate: "#aab2bc",
};

export type PhoneItem = { title: string; start: number | null; end: number | null; allDay: boolean; color: string; done: boolean; location: string };
export type PhoneSnapshot = {
  v: 1; at: number; hour24: boolean;
  days: { date: string; items: PhoneItem[] }[];
  routine: null | {
    title: string; categories: { id: string; name: string; color: string }[];
    blocks: { id: string; day0: number; day1: number; start: number; end: number; label: string; category: string }[];
    log: Record<string, string[]>;
  };
  focus: null | { goal: number; log: { day: string; minutes: number }[] };
  weather: null | { name: string; lat: number; lon: number; fahrenheit: boolean };
};

type FocusLike = { goalMinutes?: number; log?: { day: string; minutes: number }[] } | null;

/** Builds the overview. `now` is passed in so the same inputs always give the same output. */
export function buildSnapshot(doc: CalendarDocument, focus: FocusLike, now: Date, at = now.getTime()): PhoneSnapshot {
  const today = todayKey(now);
  const from = addDays(today, -1), to = addDays(today, 31);
  const color = new Map(doc.calendars.map(c => [c.id, HEX[c.color] ?? HEX.slate]));
  const shown = doc.events.filter(e => !doc.calendars.find(c => c.id === e.calendarId)?.hidden);
  const days: PhoneSnapshot["days"] = [];
  for (const [date, list] of occurrencesBetween(shown, from, to)) {
    if (!list.length) continue;
    days.push({
      date,
      items: list.map(o => {
        // Middle days of a multi-day timed event read as all day.
        const whole = o.event.allDay || o.event.start === null || !(o.first && o.last);
        return {
          title: o.event.title, allDay: whole, start: whole ? null : o.event.start, end: whole ? null : o.event.end,
          color: o.event.color ? HEX[o.event.color] : color.get(o.event.calendarId) ?? HEX.slate, done: o.done, location: o.event.location,
        };
      }),
    });
  }

  const r = doc.routine;
  const keepFrom = addDays(today, -70);
  const routine = r && r.blocks.length ? {
    title: r.title,
    categories: r.categories.map(({ id, name, color }) => ({ id, name, color })),
    blocks: r.blocks.map(({ id, day0, day1, start, end, label, category }) => ({ id, day0, day1, start, end, label, category })),
    log: Object.fromEntries(Object.entries(r.log ?? {}).filter(([k]) => k >= keepFrom)),
  } : null;

  let focusOut: PhoneSnapshot["focus"] = null;
  if (focus && Array.isArray(focus.log)) {
    const byDay = new Map<string, number>();
    for (const s of focus.log) if (s && typeof s.day === "string" && s.day >= keepFrom) byDay.set(s.day, (byDay.get(s.day) ?? 0) + (Number(s.minutes) || 0));
    focusOut = { goal: focus.goalMinutes ?? 240, log: [...byDay].map(([day, minutes]) => ({ day, minutes: Math.round(minutes) })) };
  }

  const w = doc.prefs.weather;
  return {
    v: 1, at, hour24: doc.prefs.hour24, days, routine, focus: focusOut,
    weather: w ? { name: w.name, lat: Math.round(w.lat * 100) / 100, lon: Math.round(w.lon * 100) / 100, fahrenheit: doc.prefs.fahrenheit } : null,
  };
}
