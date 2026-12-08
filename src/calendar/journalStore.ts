// Saving journal pages. Drafts live outside the view, so a page typed just before switching day,
// room or window is still written, and a quick day change never loses the newest text.
import { saveDailyEntry } from "../lib/api";
import type { DailyEntry } from "../types";

export type JournalPage = Pick<DailyEntry, "body" | "goals_json" | "plan_json">;

const unsaved = new Map<string, JournalPage>();
const saving = new Map<string, Promise<void>>();

export function draftOf(date: string): JournalPage | undefined {
  return unsaved.get(date);
}

export function setDraft(date: string, page: JournalPage) {
  unsaved.set(date, page);
}

/** True while any page is waiting to be written or is being written. */
export function hasUnsaved(): boolean {
  return unsaved.size > 0 || saving.size > 0;
}

/** Writes one day's newest draft, then any newer one typed while it was saving. */
export function saveDay(date: string): Promise<void> {
  const running = saving.get(date);
  if (running) return running;
  if (!unsaved.has(date)) return Promise.resolve();
  const run = async () => {
    let page: JournalPage | undefined;
    while ((page = unsaved.get(date))) {
      // Old daily pages may hold goals and plans; they are written back as they were.
      await saveDailyEntry(date, page.body, page.goals_json, page.plan_json);
      if (unsaved.get(date) === page) unsaved.delete(date);
    }
  };
  const result = run().finally(() => saving.delete(date));
  saving.set(date, result);
  return result;
}

/** Saves every waiting page. False when one could not be saved. */
export async function saveAllJournal(): Promise<boolean> {
  const days = new Set([...unsaved.keys(), ...saving.keys()]);
  const results = await Promise.allSettled([...days].map(saveDay));
  return results.every(r => r.status === "fulfilled");
}
