// Sends a desktop notification when a calendar event's reminder comes due, while the app is open.
import { useEffect } from "react";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";
import { addDays, formatRange, fromKey, occurrencesBetween, todayKey, type CalEvent } from "./calendarModel";
import { loadCalendar } from "./calendarStore";
import { routineMoment } from "./routineNow";

const POLL_MS = 30_000;
/** A reminder still fires this long after it came due, for a computer that just woke up. */
const LATE_MS = 10 * 60_000;
const SENT_KEY = "marginant.calendar.reminded";

/** When a reminder for this occurrence comes due. All-day events count as starting at 9am. */
export function reminderTime(event: CalEvent, startDate: string): number | null {
  if (event.remind === null) return null;
  const d = fromKey(startDate);
  const minutes = event.allDay || event.start === null ? 9 * 60 : event.start;
  d.setHours(0, minutes - event.remind, 0, 0);
  return d.getTime();
}

function sentSet(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}

export async function checkCalendarReminders(now = Date.now()) {
  const doc = await loadCalendar();
  const today = todayKey(new Date(now));
  // A "1 day before" reminder looks one day ahead.
  const days = occurrencesBetween(doc.events.filter(e => e.remind !== null), today, addDays(today, 2));
  const sent = sentSet();
  let changed = false;
  for (const list of days.values()) {
    for (const o of list) {
      if (!o.first || o.done) continue;
      const at = reminderTime(o.event, o.startDate);
      const id = `${o.event.id}@${o.startDate}@${o.event.remind}`;
      if (at === null || now < at || now - at > LATE_MS || sent.has(id)) continue;
      sent.add(id); changed = true;
      if (await isPermissionGranted()) {
        const when = o.startDate === today ? "Today" : fromKey(o.startDate).toLocaleDateString(undefined, { weekday: "long" });
        sendNotification({ title: o.event.title, body: `${when}, ${formatRange(o.event, false)}${o.event.location ? ` · ${o.event.location}` : ""}` });
      }
    }
  }
  // A routine block that just started.
  if (doc.routine?.alerts) {
    const m = routineMoment(doc.routine, new Date(now), doc.prefs.hour24);
    if (m.now && m.now.started * 60_000 <= LATE_MS) {
      const id = `routine:${m.now.block.id}@${today}@${m.now.block.start}`;
      if (!sent.has(id)) {
        sent.add(id); changed = true;
        if (await isPermissionGranted()) {
          sendNotification({ title: m.now.name, body: `Until ${m.now.until}${m.next ? ` · then ${m.next.name} at ${m.next.at}` : ""}` });
        }
      }
    }
  }
  if (changed) {
    try { localStorage.setItem(SENT_KEY, JSON.stringify([...sent].slice(-300))); } catch { /* memory only */ }
  }
}

/** Mounted once for the whole app. */
export function useCalendarReminders() {
  useEffect(() => {
    let stopped = false;
    const tick = () => { if (!stopped) void checkCalendarReminders().catch(() => undefined); };
    tick();
    const t = window.setInterval(tick, POLL_MS);
    return () => { stopped = true; window.clearInterval(t); };
  }, []);
}
