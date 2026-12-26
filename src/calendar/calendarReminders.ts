// Sends a desktop notification when a calendar event's reminder comes due, while the app is open.
import { useEffect } from "react";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";
import { loadCalendar } from "./calendarStore";
import { dueReminders, readSent } from "./reminderSchedule";
export { reminderTime } from "./reminderSchedule";

const POLL_MS = 30_000;
const SENT_KEY = "marginant.calendar.reminded";
let history: Set<string> | undefined;
let checking: Promise<void> | undefined;

function persist(sent: Set<string>) {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify([...sent].slice(-300)));
  } catch {
    /* In-memory history still prevents duplicate alerts in this session. */
  }
}

async function check(now: number) {
  const doc = await loadCalendar();
  if (!history) {
    let raw = null;
    try {
      raw = localStorage.getItem(SENT_KEY);
    } catch {
      /* storage unavailable */
    }
    history = readSent(raw, doc.events);
    if (raw && raw !== JSON.stringify([...history])) persist(history);
  }
  const notices = dueReminders(doc, now, history);
  if (!notices.length || !(await isPermissionGranted())) return;
  const count = history.size;
  for (const { id, title, body } of notices) {
    try {
      sendNotification({ title, body });
      history.add(id);
    } catch {
      /* Retry this notification on the next check. */
    }
  }
  if (history.size !== count) persist(history);
}

// Focus changes, timer ticks and Strict Mode can overlap while loading the calendar.
export function checkCalendarReminders(now = Date.now()) {
  return (checking ??= check(now).finally(() => {
    checking = undefined;
  }));
}

/** Mounted once for the whole app. */
export function useCalendarReminders() {
  useEffect(() => {
    let timer: number;
    const tick = () => {
      window.clearTimeout(timer);
      void checkCalendarReminders().catch(() => undefined);
      // Timed reminders are minute-aligned. Re-align after sleep or throttled timers.
      timer = window.setTimeout(tick, POLL_MS - (Date.now() % POLL_MS));
    };
    const visible = () => {
      if (!document.hidden) tick();
    };
    tick();
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
}
