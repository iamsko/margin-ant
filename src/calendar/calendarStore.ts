// Loads the calendar document once and saves it shortly after each change.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { readCalendar, type CalendarDocument } from "./calendarModel";

const BROWSER_KEY = "marginant.calendar.v1";
const SAVE_DELAY = 350;

export async function loadCalendar(): Promise<CalendarDocument> {
  if (isTauri()) return readCalendar(await invoke<unknown>("get_calendar"));
  try { return readCalendar(JSON.parse(localStorage.getItem(BROWSER_KEY) ?? "null")); } catch { return readCalendar(null); }
}

async function storeCalendar(document: CalendarDocument): Promise<void> {
  if (isTauri()) await invoke("save_calendar", { document });
  else localStorage.setItem(BROWSER_KEY, JSON.stringify(document));
}

export type SaveStatus = "loading" | "saved" | "saving" | "error";

export function useCalendarDocument() {
  const [doc, setDoc] = useState<CalendarDocument | null>(null);
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [error, setError] = useState("");
  const pending = useRef<CalendarDocument | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    loadCalendar().then(d => { if (live) { setDoc(d); setStatus("saved"); } })
      .catch(err => { if (live) { setError(String(err)); setStatus("error"); } });
    return () => { live = false; };
  }, []);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return true;
    pending.current = null;
    setStatus("saving");
    try {
      await storeCalendar(next);
      setStatus(pending.current ? "saving" : "saved");
      setError("");
      return true;
    } catch (err) {
      pending.current ??= next;
      setError(String(err));
      setStatus("error");
      return false;
    }
  }, []);

  const update = useCallback((change: (d: CalendarDocument) => CalendarDocument) => {
    setDoc(current => {
      if (!current) return current;
      const next = change(current);
      if (next === current) return current;
      pending.current = next;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
      setStatus("saving");
      return next;
    });
  }, [flush]);

  useWindowCloseSave(() => flush());
  useEffect(() => () => { void flush(); }, [flush]);

  return { doc, update, status, error, flush };
}
