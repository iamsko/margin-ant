// Times are local wall-clock minutes. The occurrence date, not the poll date, identifies a reminder.
import {
  addDays,
  formatRange,
  fromKey,
  occurrenceDone,
  startsOn,
  todayKey,
  type CalendarDocument,
  type CalEvent,
} from "./calendarModel.ts";
import { isBlockDone } from "./routineAnalytics.ts";
import { DAY_MIN } from "./routineModel.ts";
import { routineMoment } from "./routineNow.ts";

const MINUTE = 60_000;
export const LATE_MS = 10 * MINUTE;
export type Notice = { id: string; title: string; body: string };
const startMinute = (event: CalEvent) => (event.allDay || event.start == null ? 9 * 60 : event.start);
const validLead = (n: number | null): n is number => Number.isSafeInteger(n) && n !== null && n >= 0;

/** Whole days keep the same clock time across DST. Shorter offsets use elapsed minutes. */
export function reminderTime(event: CalEvent, startDate: string): number | null {
  const lead = event.remind;
  const minute = startMinute(event);
  if (!validLead(lead) || !Number.isInteger(minute) || minute < 0 || minute >= DAY_MIN) return null;
  const date = fromKey(startDate);
  date.setDate(date.getDate() - Math.floor(lead / DAY_MIN));
  date.setHours(0, minute, 0, 0);
  const at = date.getTime() - (lead % DAY_MIN) * MINUTE;
  return Number.isFinite(at) ? at : null;
}

/** Existing saved keys omitted the start time. Bind those keys to the current schedule once. */
export function readSent(raw: string | null, events: readonly CalEvent[]): Set<string> {
  const sent = new Set<string>();
  if (!raw) return sent;
  try {
    const prior = JSON.parse(raw);
    if (!Array.isArray(prior)) return sent;
    const byId = new Map(events.map((e) => [e.id, e]));
    for (const key of prior) {
      if (typeof key !== "string") continue;
      const match = /^(.+)@\d{4}-\d{2}-\d{2}@\d+$/.exec(key);
      const event = match && byId.get(match[1]);
      sent.add(event ? key + "@" + startMinute(event) : key);
    }
  } catch {
    /* Ignore unreadable notification history. */
  }
  return sent;
}

/** Select a batch without marking it delivered. Denied permission or a failed send can be retried. */
export function dueReminders(doc: CalendarDocument, now: number, sent: ReadonlySet<string>): Notice[] {
  const notices: Notice[] = [];
  const seen = new Set(sent);
  const clock = new Date(now);
  const today = todayKey(clock);
  for (const event of doc.events) {
    const lead = event.remind;
    if (!validLead(lead)) continue;
    // Reverse the lead at both ends of the catch-up window. This catches yesterday's late
    // reminder after midnight as well as tomorrow's early reminder before midnight.
    const dateAt = (time: number) =>
      addDays(todayKey(new Date(time + (lead % DAY_MIN) * MINUTE)), Math.floor(lead / DAY_MIN));
    for (const day of new Set([dateAt(now - LATE_MS), dateAt(now)])) {
      if (!startsOn(event, day) || occurrenceDone(event, day)) continue;
      const at = reminderTime(event, day);
      if (at === null || now < at || now - at > LATE_MS) continue;
      const id = `${event.id}@${day}@${lead}@${startMinute(event)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const when =
        day === today
          ? "Today"
          : day === addDays(today, 1)
            ? "Tomorrow"
            : fromKey(day).toLocaleDateString(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              });
      const range = formatRange(event, doc.prefs.hour24);
      notices.push({
        id,
        title: event.title || "Reminder",
        body: `${when}, ${range}${event.location ? " · " + event.location : ""}`,
      });
    }
  }
  const routine = doc.routine;
  if (routine?.alerts) {
    const { now: current, next } = routineMoment(routine, clock, doc.prefs.hour24);
    if (current && current.started * MINUTE <= LATE_MS) {
      const { block } = current;
      // The timetable column may run into the next morning. Its original date is stable across midnight.
      const column = block.start + current.started >= DAY_MIN ? addDays(today, -1) : today;
      const id = `routine:${block.id}@${column}@${block.start}`;
      if (!seen.has(id) && !isBlockDone(routine, column, block)) {
        notices.push({
          id,
          title: current.name,
          body: `Until ${current.until}${next ? " · then " + next.name + " at " + next.at : ""}`,
        });
      }
    }
  }
  return notices;
}
