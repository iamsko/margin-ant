import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { readCalendar, type CalendarDocument } from "./calendarModel";
import { mergeCalendar } from "./calendarMerge";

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

// Every calendar pane in this webview renders the same immutable snapshot.
// base is the document we last read or saved, before any pending edits.
type Snapshot = { doc: CalendarDocument | null; status: SaveStatus; error: string };
let snapshot: Snapshot = { doc: null, status: "loading", error: "" };
let base: CalendarDocument | null = null;
const getSnapshot = () => snapshot;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;
let timer: number | undefined;
let saving: Promise<boolean> | undefined;
let readId = 0;

function publish(doc: CalendarDocument | null, status: SaveStatus, error = "") {
  snapshot = { doc, status, error };
  listeners.forEach(fn => fn());
}

async function refresh() {
  // A dirty window will re-read and merge when it acquires the write lock.
  if (!listeners.size || snapshot.doc !== base) return;
  const id = ++readId;
  try {
    const latest = await loadCalendar();
    if (id !== readId) return;
    // Keep identities for unchanged boards and their open editors.
    base = base ? mergeCalendar(base, base, latest) : latest;
    publish(base, "saved");
  } catch (err) {
    if (id === readId) publish(snapshot.doc, "error", String(err));
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    if (!channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(BROWSER_KEY);
      channel.onmessage = refresh;
    }
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    ++readId;
    void flush().then(() => {
      if (listeners.size) return;
      channel?.close();
      channel = undefined;
      if (snapshot.doc === base) {
        base = null;
        publish(null, "loading");
      }
    });
  };
}

function update(change: (d: CalendarDocument) => CalendarDocument) {
  if (!snapshot.doc) return;
  const next = change(snapshot.doc);
  if (next === snapshot.doc) return;
  ++readId;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), SAVE_DELAY);
  publish(next, "saving");
}

async function commit() {
  const next = snapshot.doc;
  if (!base || !next || next === base) return;
  const merged = mergeCalendar(base, next, await loadCalendar());
  await storeCalendar(merged);
  // More edits may have arrived during either IPC call. Apply those on top
  // of the merged result, then let the same flush finish saving them.
  const current = snapshot.doc === next ? merged : mergeCalendar(next, snapshot.doc!, merged);
  base = merged;
  publish(current, current === base ? "saved" : "saving");
  channel?.postMessage("saved");
}

async function drain(): Promise<boolean> {
  try {
    if (snapshot.status === "error") publish(snapshot.doc, "saving");
    while (snapshot.doc !== base) {
      if (navigator.locks) await navigator.locks.request(BROWSER_KEY, commit);
      else await commit();
    }
    return true;
  } catch (err) {
    publish(snapshot.doc, "error", String(err));
    return false;
  }
}

function flush(): Promise<boolean> {
  window.clearTimeout(timer);
  if (saving) return saving;
  if (snapshot.doc === base) return Promise.resolve(true);
  saving = drain().finally(() => { saving = undefined; });
  return saving;
}

export function useCalendarDocument() {
  const current = useSyncExternalStore(subscribe, getSnapshot);
  useWindowCloseSave(flush);
  return { ...current, update, flush };
}
