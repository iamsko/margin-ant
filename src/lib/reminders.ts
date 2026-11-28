import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { getDailyEntry } from "./api";
import { toDateKey } from "./dailyDate";
import { fmtTime, nowMinutes, parsePlan, REMIND_OPTIONS } from "./dayPlan";

const POLL_MS = 20_000;
const MAX_ADVANCE_MIN = Math.max(...REMIND_OPTIONS.map(option => option.value ?? 0));
/** A reminder still fires up to this long after its block starts. */
const LATE_GRACE_MIN = 5;

/** Asks once for permission to show desktop notifications. Resolves to whether it is granted. */
export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  } catch {
    return false;
  }
}

async function deliver(title: string, body: string): Promise<void> {
  try {
    if (await isPermissionGranted()) {
      sendNotification({ title, body });
    }
  } catch {
    // The in-app toast below still shows.
  }
}

function firedKey(date: string, id: string, start: number, remind: number): string {
  return `folio-reminder:${date}:${id}:${start}:${remind}`;
}

function alreadyFired(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

function markFired(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Without storage a reminder may repeat after a restart. Acceptable.
  }
}

/**
 * Polls today's plan and fires each block's reminder once.
 * Runs only while the app is open. Returns a stop function.
 */
export function startReminderScheduler(
  onFire: (title: string, body: string) => void
): () => void {
  let stopped = false;

  const checkDate = async (date: string, relativeNow: number) => {
    let blocks;
    try {
      blocks = parsePlan((await getDailyEntry(date)).plan_json);
    } catch {
      return;
    }
    for (const block of blocks) {
      if (stopped) return;
      if (block.remind === null || block.done) continue;
      const untilStart = block.start - relativeNow;
      if (untilStart > block.remind || untilStart <= -LATE_GRACE_MIN) continue;
      const key = firedKey(date, block.id, block.start, block.remind);
      if (alreadyFired(key)) continue;
      markFired(key);

      const title = block.name || "Reminder";
      const when = untilStart > 0 ? `Starts in ${untilStart} min` : "Starting now";
      const body = `${when} · ${fmtTime(block.start)}`;
      onFire(title, body);
      void deliver(title, body);
    }
  };

  const tick = async () => {
    const clock = new Date();
    const now = nowMinutes(clock);
    await checkDate(toDateKey(clock), now);
    // A reminder for tomorrow's first block can fall before midnight.
    if (!stopped && now >= 1440 - MAX_ADVANCE_MIN) {
      clock.setDate(clock.getDate() + 1);
      await checkDate(toDateKey(clock), now - 1440);
    }
  };
  void tick();
  const timer = window.setInterval(() => void tick(), POLL_MS);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
