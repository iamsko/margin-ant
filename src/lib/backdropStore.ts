// Keeps the pictures of the "Your picture" theme, brings new ones in, and tells every window when something changes.
import { useSyncExternalStore } from "react";
import "../styles/backdrop.css";
import { discardBackdrop, stageBackdropAddress, stageBackdropData, stageBackdropFile } from "./api";
import { addBackdrop, autoLook, changeLook, currentBackdrop, NEW_LOOK, pageVars, parseBackdrops, readColours, removeBackdrop, removeSaved, renameSaved, saveCurrent, showSaved, usePreset, type Backdrop, type BackdropKind, type Backdrops, type Look } from "./backdrop.ts";
import { mediaSrc } from "./mediaSrc";
import { applyTheme, BACKDROP_KEY } from "./themes";
import { fileToBase64 } from "../components/timeUtils";
import type { ImportedMedia } from "../types";

const listeners = new Set<() => void>();
let state = read();
let saving = 0;
let worn: Record<string, string> = {};

function read(): Backdrops {
  try { return parseBackdrops(localStorage.getItem(BACKDROP_KEY)); } catch { return parseBackdrops(null); }
}

function show() {
  // Only what changed is touched: most settings change the picture alone, and the page is then left in peace.
  const item = currentBackdrop(state);
  const next = item ? pageVars(item) : {};
  const { style } = document.documentElement;
  for (const [name, value] of Object.entries(next)) if (worn[name] !== value) style.setProperty(name, value);
  for (const name of Object.keys(worn)) if (!(name in next)) style.removeProperty(name);
  worn = next;
  listeners.forEach((changed) => changed());
}

function save() {
  window.clearTimeout(saving);
  saving = 0;
  try { localStorage.setItem(BACKDROP_KEY, JSON.stringify(state)); } catch { /* lasts until the app closes */ }
}

function set(next: Backdrops) {
  const tone = currentBackdrop(state)?.look.tone;
  state = next;
  show();
  // A slider changes many times a second: write once it rests.
  window.clearTimeout(saving);
  saving = window.setTimeout(save, 250);
  if (currentBackdrop(next)?.look.tone !== tone && document.documentElement.dataset.theme === "picture") {
    save();
    applyTheme(document.documentElement, "picture");
  }
}
window.addEventListener("pagehide", () => { if (saving) save(); });
window.addEventListener("storage", (event) => {
  if (event.key !== BACKDROP_KEY) return;
  state = read();
  show();
  if (document.documentElement.dataset.theme === "picture") applyTheme(document.documentElement, "picture");
});
show();

export const useBackdrops = () => useSyncExternalStore(
  (changed) => { listeners.add(changed); return () => { listeners.delete(changed); }; },
  () => state,
);

// ---- undo: one step for each thing the person did, not for each pixel a slider moved ----
type Step = Pick<Backdrops, "current" | "items" | "saved">;
let past: Step[] = [], future: Step[] = [];
let lastKind = "", lastAt = 0;
function remember(kind: string) {
  const now = performance.now();
  if (kind !== lastKind || now - lastAt > 900) { past = [...past.slice(-60), state]; future = []; }
  lastKind = kind;
  lastAt = now;
}
/** Goes back or forward through looks. Pictures that are on the shelf now stay there. */
function travel(from: Step[], to: Step[]): Step[] | null {
  const step = from[from.length - 1];
  if (!step) return null;
  to.push(state);
  lastKind = "";
  const looks = new Map(step.items.map((i) => [i.id, i.look]));
  const items = state.items.map((i) => (looks.has(i.id) ? { ...i, look: looks.get(i.id)! } : i));
  const rest = from.slice(0, -1);
  if (from === past) past = rest; else future = rest;
  set({ ...state, items, current: items.some((i) => i.id === step.current) ? step.current : state.current });
  return rest;
}
export const undoLook = () => void travel(past, future);
export const redoLook = () => void travel(future, past);
export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;

export const setLook = (change: Partial<Look>) => { remember(Object.keys(change).join()); set(changeLook(state, change)); };
export const resetLook = () => { const now = currentBackdrop(state); if (now) { remember("reset"); set(changeLook(state, { ...NEW_LOOK, tone: now.look.tone })); } };
export const makeItNice = () => { const now = currentBackdrop(state); if (now) { remember("auto"); set(changeLook(state, autoLook(now))); } };

/** Pictures brought in before their colours were kept get them now, from the small copy. */
export async function findPalette() {
  const item = currentBackdrop(state);
  if (!item || item.palette.length || !item.thumb) return;
  const small = new Image();
  small.src = item.thumb;
  await small.decode();
  const { palette } = readColours(draw(small, 40, 40).pixels());
  set({ ...state, items: state.items.map((i) => (i.id === item.id ? { ...i, palette } : i)) });
}

// ---- things that are not saved: the panel, moving the picture by hand, and a look at the untouched picture ----
export interface Workbench { open: boolean; placing: boolean; compare: boolean }
let bench: Workbench = { open: false, placing: false, compare: false };
export const setBench = (change: Partial<Workbench>) => { bench = { ...bench, ...change }; listeners.forEach((changed) => changed()); };
const watch = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; };
export const useBench = () => useSyncExternalStore(watch, () => bench);

export const showBackdrop = (id: string) => { remember("show" + id); set({ ...state, current: id }); };
export const setPlaying = (playing: boolean) => set({ ...state, playing });
export const setRest = (rest: boolean) => set({ ...state, rest });
function setAndSweep(next: { state: Backdrops; dropped: Backdrop[] }) {
  set(next.state);
  for (const old of next.dropped) void discardBackdrop(old.path).catch(() => undefined);
}
export const forgetBackdrop = (id: string) => setAndSweep(removeBackdrop(state, id));
export const applyPreset = (id: string) => { remember("preset" + id); set(usePreset(state, id)); };
export const saveLook = (name: string) => set(saveCurrent(state, crypto.randomUUID(), name));
export const openSaved = (id: string) => { remember("saved" + id); set(showSaved(state, id)); };
export const nameSaved = (id: string, name: string) => set(renameSaved(state, id, name));
export const forgetSaved = (id: string) => setAndSweep(removeSaved(state, id));

// ---- files ----

let latest: { url: string; blob: Promise<Blob> } | null = null;
/** The whole file, held in memory: a video then loops without a gap, and Linux can play it at all. */
export function backdropFile(url: string): Promise<Blob> {
  if (latest?.url !== url) {
    const blob = fetch(mediaSrc(url)).then((reply) => (reply.ok ? reply.blob() : Promise.reject(new Error(String(reply.status)))));
    latest = { url, blob };
    blob.catch(() => { if (latest?.blob === blob) latest = null; });
  }
  return latest!.blob;
}

interface AnimationReader { tracks: { ready: Promise<void>; selectedTrack: { animated: boolean } | null }; close(): void }
async function isAnimated(blob: Blob): Promise<boolean> {
  if (blob.type === "image/gif") return true;
  const Reader = (globalThis as { ImageDecoder?: new (from: { data: ReadableStream; type: string }) => AnimationReader }).ImageDecoder;
  if (!Reader || !["image/webp", "image/avif", "image/png"].includes(blob.type)) return false;
  try {
    const reader = new Reader({ data: blob.stream(), type: blob.type });
    await reader.tracks.ready;
    const moves = reader.tracks.selectedTrack?.animated ?? false;
    reader.close();
    return moves;
  } catch { return false; }
}

function openVideo(address: string): Promise<HTMLVideoElement> {
  return new Promise((done, failed) => {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.onloadeddata = () => done(video);
    video.onerror = () => failed(new Error("video"));
    video.src = address;
  });
}

const CANNOT_PLAY = "This computer cannot show that file. For a video, try an MP4 (H.264) or WebM.";

/** A copy of the picture drawn at this size. */
function draw(picture: HTMLVideoElement | HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const page = canvas.getContext("2d", { willReadFrequently: true })!;
  page.imageSmoothingQuality = "high";
  page.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return { canvas, pixels: () => page.getImageData(0, 0, canvas.width, canvas.height).data };
}

/** Opens a new file to learn its size and colours, and to make sure it can be shown before anything changes. */
async function describe(file: ImportedMedia): Promise<Backdrop> {
  let address = "", video: HTMLVideoElement | null = null;
  try {
    const blob = await backdropFile(file.media_url);
    address = URL.createObjectURL(blob);
    const still = new Image();
    if (blob.type.startsWith("video/")) video = await openVideo(address);
    else { still.src = address; await still.decode(); }
    const picture = video ?? still;
    const width = video?.videoWidth ?? still.naturalWidth, height = video?.videoHeight ?? still.naturalHeight;
    if (!width || !height) throw new Error("empty");
    const kind: BackdropKind = video ? "video" : (await isAnimated(blob)) ? "moving" : "still";
    const small = Math.min(1, 360 / Math.max(width, height));
    return {
      id: crypto.randomUUID(), url: file.media_url, path: file.media_path, kind, width, height,
      thumb: draw(picture, width * small, height * small).canvas.toDataURL("image/jpeg", 0.72),
      ...readColours(draw(picture, 40, 40).pixels()),
      look: { ...NEW_LOOK, tone: document.documentElement.dataset.scheme === "light" ? "light" : "dark" },
    };
  } catch {
    void discardBackdrop(file.media_path).catch(() => undefined);
    throw CANNOT_PLAY;
  } finally {
    if (video) { video.removeAttribute("src"); video.load(); }
    URL.revokeObjectURL(address);
  }
}

async function bringIn(copy: () => Promise<ImportedMedia>) {
  const item = await describe(await copy());
  // Read only now: something may have changed while a long download ran.
  setAndSweep(addBackdrop(state, item));
  setBench({ open: true });
}

export const addFromPath = (path: string) => bringIn(() => stageBackdropFile(path));
export const addFromLink = (address: string) => bringIn(() => stageBackdropAddress(address));
export function addFromFile(file: File) {
  if (file.size > 300 * 1024 * 1024) return Promise.reject("That file is larger than 300 MB. Choose a shorter video.");
  const name = /\.[a-z0-9]+$/i.test(file.name) ? file.name : `pasted.${file.type.split("/")[1] ?? "png"}`;
  return bringIn(async () => stageBackdropData(name, await fileToBase64(file)));
}
