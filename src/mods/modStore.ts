// Loads a small room's document once and saves it shortly after each change. Kept in the vault
// database in the app, and in this browser's storage in a plain browser.
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useWindowCloseSave } from "../lib/windowCloseSave";

// A mod's id. Built-in rooms and loose-file mods use the same store.
export type ModName = string;
const SAVE_DELAY = 350;
const browserKey = (room: ModName) => `marginant.mod.${room}.v1`;
export const makeId = () => crypto.randomUUID();

/** These rooms are on unless they were turned off in Settings › Mods. */
export function modOn(room: ModName): boolean {
  try { return localStorage.getItem(`folio.${room}-mod`) !== "off"; } catch { return true; }
}

export async function loadMod<T>(room: ModName, read: (raw: unknown) => T): Promise<T> {
  if (isTauri()) return read(await invoke<unknown>("get_mod", { room }));
  try { return read(JSON.parse(localStorage.getItem(browserKey(room)) ?? "null")); } catch { return read(null); }
}
export async function storeMod(room: ModName, document: unknown): Promise<void> {
  if (isTauri()) await invoke("save_mod", { room, document });
  else localStorage.setItem(browserKey(room), JSON.stringify(document));
}

export type Toast = { text: string; undo: () => void; id: number };

/** A room's document, with saving and an Undo for anything removed. `read` must not change between renders. */
export function useModDocument<T>(room: ModName, read: (raw: unknown) => T) {
  const [doc, setDoc] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const current = useRef<T | null>(null);
  const pending = useRef<T | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    loadMod(room, read).then(d => { if (live) { current.current = d; setDoc(d); } }).catch(err => { if (live) setError(String(err)); });
    return () => { live = false; };
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (next === null) return true;
    pending.current = null;
    try { await storeMod(room, next); setError(""); return true; }
    catch (err) { pending.current ??= next; setError(`Could not save: ${String(err)}`); return false; }
  }, [room]);

  const put = useCallback((next: T) => {
    current.current = next; pending.current = next; setDoc(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
  }, [flush]);

  const update = useCallback((change: (d: T) => T) => {
    if (current.current === null) return;
    const next = change(current.current);
    if (next !== current.current) put(next);
  }, [put]);

  /** Removes something, with an Undo that brings back only that and keeps whatever was done since. */
  const remove = useCallback((text: string, change: (d: T) => T, undo?: (d: T) => T) => {
    const before = current.current;
    if (before === null) return;
    update(change);
    const id = Date.now();
    setToast({ text, id, undo: () => { if (undo) update(undo); else put(before); setToast(null); } });
    window.setTimeout(() => setToast(t => t?.id === id ? null : t), 7000);
  }, [update, put]);

  useWindowCloseSave(() => flush());
  useEffect(() => () => { void flush(); }, [flush]);

  /** Reads the saved document again, for when something else (the helper) changed it. */
  const reload = useCallback(async () => {
    window.clearTimeout(timer.current);
    pending.current = null;
    try { const d = await loadMod(room, read); current.current = d; setDoc(d); } catch (err) { setError(String(err)); }
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps

  return { doc, update, remove, error, flush, toast, reload };
}

/** Today's date key, rolling over at midnight. */
export function useToday(today: () => string): string {
  const [day, setDay] = useState(today);
  useEffect(() => { const t = window.setInterval(() => setDay(today()), 60_000); return () => window.clearInterval(t); }, [today]);
  return day;
}
