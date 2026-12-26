// The "Your picture" theme: a picture or a looping video behind the whole app.
// Pure logic, no screen code, so it can be tested. backdropStore.ts keeps it, components/Backdrop.tsx paints it.
import { readableOn } from "./textLook.ts";

export type Tone = "dark" | "light";
/** "moving" is a GIF or another animated picture, which only the browser itself can play. */
export type BackdropKind = "still" | "moving" | "video";

export type FadeFrom = "edges" | "top" | "bottom" | "left" | "right";
export const FADES: { id: FadeFrom; name: string }[] = [
  { id: "edges", name: "Edges" }, { id: "top", name: "Top" }, { id: "bottom", name: "Bottom" }, { id: "left", name: "Left" }, { id: "right", name: "Right" },
];

export interface Look {
  // The picture
  /** "fill" covers the window; "whole" shows all of the picture, with a soft copy of it around. */
  fit: "fill" | "whole";
  flip: boolean;
  /** Which part stays in view, as percentages, and how close. */
  x: number; y: number; zoom: number;
  /** Pixels. */
  blur: number;
  sharp: number;
  /** How far it melts into the page, 0 to 100, and from where. */
  fade: number;
  fadeFrom: FadeFrom;
  // Light
  light: number;
  contrast: number;
  /** How far the picture is darkened (lightened on light glass), 0 to 90. */
  dim: number;
  // Colour
  /** Strength of the picture's colours: 0 is grey, 100 is as it is. */
  colour: number;
  warmth: number;
  /** One colour laid over the whole picture. No colour named means the picture's own. */
  wash: number;
  washColour: string;
  grain: number;
  // Glass
  /** Light words on dark glass, or dark words on light glass. */
  tone: Tone;
  /** How much shows through where you write, and through the panels beside it, 0 to 100. */
  glass: number;
  side: number;
  /** How much of the accent colour is in the glass. */
  glassTint: number;
  /** How clear the lines between panels are. */
  lines: number;
  /** A soft shadow under words. */
  shadow: number;
  /** Buttons, links and glass. No colour named means the picture's own. */
  accent: string;
  // Motion
  /** A slow drift. */
  drift: number;
  speed: number;
}
type NumberKey = { [K in keyof Look]: Look[K] extends number ? K : never }[keyof Look];
export interface Backdrop {
  id: string; url: string; path: string; kind: BackdropKind; width: number; height: number;
  /** A small copy for the shelf and for the first moment after the app opens. */
  thumb: string;
  tint: string;
  /** Up to five of its main colours. */
  palette: string[];
  /** The brightest and darkest large areas, 0 to 255. */
  bright: number; dark: number;
  look: Look;
  /** Taken off the shelf, but still needed by a saved one. */
  hidden?: true;
}
/** A picture together with the look it was saved with. */
export interface Saved { id: string; name: string; item: string; look: Look }
export interface Backdrops { current: string | null; items: Backdrop[]; saved: Saved[]; playing: boolean; rest: boolean }

export const KEEP = 12;
export const MAX_BLUR = 80;
export const MAX_ZOOM = 4;
export const NEW_LOOK: Look = {
  fit: "fill", flip: false, x: 50, y: 50, zoom: 1, blur: 0, sharp: 30, fade: 0, fadeFrom: "edges",
  light: 0, contrast: 0, dim: 25, colour: 100, warmth: 0, wash: 0, washColour: "", grain: 0,
  tone: "dark", glass: 48, side: 48, glassTint: 30, lines: 40, shadow: 0, accent: "", drift: 0, speed: 1,
};
export const EMPTY: Backdrops = { current: null, items: [], saved: [], playing: true, rest: true };

export const RANGE: Record<NumberKey, [number, number]> = {
  x: [0, 100], y: [0, 100], zoom: [1, MAX_ZOOM], blur: [0, MAX_BLUR], sharp: [0, 100], fade: [0, 100],
  light: [-100, 100], contrast: [-100, 100], dim: [0, 90], colour: [0, 200], warmth: [-100, 100], wash: [0, 100], grain: [0, 100],
  glass: [0, 100], side: [0, 100], glassTint: [0, 100], lines: [0, 100], shadow: [0, 100], drift: [0, 100], speed: [0.25, 2],
};
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const within = (v: unknown, [low, high]: [number, number], otherwise: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : otherwise;

function cleanLook(raw: unknown): Look {
  const saved = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const look: Look = {
    ...NEW_LOOK,
    tone: saved.tone === "light" ? "light" : "dark", fit: saved.fit === "whole" ? "whole" : "fill", flip: saved.flip === true,
    fadeFrom: FADES.find((f) => f.id === saved.fadeFrom)?.id ?? "edges",
    washColour: isHex(saved.washColour) ? saved.washColour : "", accent: isHex(saved.accent) ? saved.accent : "",
  };
  // Looks saved before the side panels had their own setting used one for both.
  const from: Record<string, unknown> = { ...saved, side: saved.side ?? saved.glass };
  for (const key of Object.keys(RANGE) as NumberKey[]) look[key] = within(from[key], RANGE[key], NEW_LOOK[key]);
  return look;
}

function cleanItem(raw: unknown): Backdrop | null {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof b.id !== "string" || typeof b.url !== "string" || typeof b.path !== "string") return null;
  return {
    id: b.id, url: b.url, path: b.path,
    kind: b.kind === "video" || b.kind === "moving" ? b.kind : "still",
    width: within(b.width, [1, 1e5], 1600), height: within(b.height, [1, 1e5], 900),
    thumb: typeof b.thumb === "string" && b.thumb.startsWith("data:image/") ? b.thumb : "",
    tint: isHex(b.tint) ? b.tint : "#4a5058",
    palette: Array.isArray(b.palette) ? b.palette.filter(isHex).slice(0, 5) : [],
    bright: within(b.bright, [0, 255], 255), dark: within(b.dark, [0, 255], 0),
    look: cleanLook(b.look),
    ...(b.hidden === true && { hidden: true as const }),
  };
}

export function parseBackdrops(raw: string | null | undefined): Backdrops {
  try {
    const saved = JSON.parse(raw || "null") as Record<string, unknown> | null;
    const items = Array.isArray(saved?.items) ? saved.items.map(cleanItem).filter((i): i is Backdrop => i !== null) : [];
    if (!saved || !items.length) return EMPTY;
    const listed = (Array.isArray(saved.saved) ? saved.saved : []) as Partial<Saved>[];
    const kept = listed.filter((s) => typeof s?.id === "string" && items.some((i) => i.id === s.item))
      .map((s) => ({ id: s.id!, name: String(s.name ?? "").slice(0, 40) || "Saved", item: s.item!, look: cleanLook(s.look) }));
    return { items, saved: kept, current: items.some((i) => i.id === saved.current) ? String(saved.current) : items[0].id, playing: saved.playing !== false, rest: saved.rest !== false };
  } catch { return EMPTY; }
}

export const currentBackdrop = (state: Backdrops) => state.items.find((i) => i.id === state.current);

/** Puts a new picture first and shows it. It takes over the look of the last one, framed afresh. */
export function addBackdrop(state: Backdrops, item: Backdrop): { state: Backdrops; dropped: Backdrop[] } {
  const last = currentBackdrop(state)?.look ?? item.look;
  const added = { ...item, look: { ...last, x: 50, y: 50, zoom: 1, speed: 1 } };
  let shown = 0;
  return sweep({ ...state, current: added.id, items: [added, ...state.items].map((i) => (i.hidden || ++shown <= KEEP ? i : { ...i, hidden: true })) });
}

/** Lets go of pictures that are neither on the shelf nor part of a saved one. `dropped` are the files to delete. */
function sweep(state: Backdrops): { state: Backdrops; dropped: Backdrop[] } {
  const needed = (i: Backdrop) => !i.hidden || state.saved.some((s) => s.item === i.id);
  const items = state.items.filter(needed);
  const current = items.some((i) => i.id === state.current) ? state.current : (items.find((i) => !i.hidden) ?? items[0])?.id ?? null;
  return { state: { ...state, items, current }, dropped: state.items.filter((i) => !needed(i)) };
}

export function removeBackdrop(state: Backdrops, id: string) {
  const next = sweep({ ...state, items: state.items.map((i) => (i.id === id ? { ...i, hidden: true as const } : i)) });
  const left = next.state.items.find((i) => !i.hidden);
  // The one on screen was taken away: show the next one on the shelf.
  return state.current === id && left ? { ...next, state: { ...next.state, current: left.id } } : next;
}

// ---- ready-made looks, and saved ones ----

type Style = Omit<Look, "x" | "y" | "zoom" | "fit" | "flip" | "speed" | "tone">;
const { x: _x, y: _y, zoom: _zoom, fit: _fit, flip: _flip, speed: _speed, tone: _tone, ...PLAIN } = NEW_LOOK;
const style = (change: Partial<Style>): Style => ({ ...PLAIN, ...change });
/** These set how the picture looks, and leave its framing alone. */
export const PRESETS: { id: string; name: string; look: Style }[] = [
  { id: "clear", name: "Clear", look: style({}) },
  { id: "showcase", name: "Showcase", look: style({ glass: 80, side: 92, dim: 8, contrast: 8, colour: 112, sharp: 45, shadow: 45 }) },
  { id: "focus", name: "Focus", look: style({ glass: 16, side: 62, dim: 38, blur: 4, colour: 85 }) },
  { id: "dream", name: "Dream", look: style({ glass: 62, side: 72, dim: 14, blur: 30, light: 10, colour: 140, grain: 14 }) },
  { id: "cinema", name: "Cinema", look: style({ glass: 58, side: 70, dim: 30, fade: 55, contrast: 18, colour: 88, warmth: -14, grain: 12 }) },
  { id: "golden", name: "Golden", look: style({ glass: 55, side: 62, dim: 22, light: 6, warmth: 55, colour: 112, fade: 25, grain: 10 }) },
  { id: "night", name: "Night", look: style({ glass: 60, side: 70, dim: 46, light: -14, contrast: 10, colour: 72, warmth: -45 }) },
  { id: "film", name: "Old film", look: style({ glass: 52, side: 58, dim: 24, contrast: -22, light: 6, colour: 72, warmth: 22, grain: 46, sharp: 10 }) },
  { id: "mono", name: "No colour", look: style({ glass: 50, side: 58, dim: 28, contrast: 20, colour: 0, grain: 18 }) },
  { id: "ink", name: "One colour", look: style({ glass: 50, side: 58, dim: 26, contrast: 14, colour: 60, wash: 85 }) },
];
export function usePreset(state: Backdrops, id: string): Backdrops {
  const preset = PRESETS.find((p) => p.id === id);
  return preset ? changeLook(state, preset.look) : state;
}

const sameLook = (a: Look, b: Look) => (Object.keys(NEW_LOOK) as (keyof Look)[]).every((key) => a[key] === b[key]);
const matches = (state: Backdrops, s: Saved) => { const now = currentBackdrop(state); return !!now && s.item === now.id && sameLook(s.look, now.look); };
/** The saved one that is on screen exactly as it was saved. */
export const savedOnScreen = (state: Backdrops) => state.saved.find((s) => matches(state, s));
export const isSaved = (state: Backdrops) => savedOnScreen(state) !== undefined;

export function saveCurrent(state: Backdrops, id: string, name: string): Backdrops {
  const now = currentBackdrop(state);
  if (!now) return state;
  return { ...state, saved: [...state.saved, { id, name: name.trim().slice(0, 40) || `Saved ${state.saved.length + 1}`, item: now.id, look: now.look }] };
}
export function showSaved(state: Backdrops, id: string): Backdrops {
  const one = state.saved.find((s) => s.id === id);
  return one ? { ...state, current: one.item, items: state.items.map((i) => (i.id === one.item ? { ...i, look: one.look } : i)) } : state;
}
export const renameSaved = (state: Backdrops, id: string, name: string): Backdrops =>
  ({ ...state, saved: state.saved.map((s) => (s.id === id && name.trim() ? { ...s, name: name.trim().slice(0, 40) } : s)) });
export const removeSaved = (state: Backdrops, id: string) => sweep({ ...state, saved: state.saved.filter((s) => s.id !== id) });

export const changeLook = (state: Backdrops, change: Partial<Look>): Backdrops =>
  ({ ...state, items: state.items.map((i) => (i.id === state.current ? { ...i, look: cleanLook({ ...i.look, ...change }) } : i)) });

// ---- framing ----

export interface Size { width: number; height: number }
export interface Box extends Size { x: number; y: number }

/** Where the whole picture lies, in the window's pixels. Parts of it may lie outside. */
export function placeBox(media: Size, box: Size, look: Pick<Look, "fit" | "x" | "y" | "zoom">): Box {
  const [across, down] = [box.width / media.width, box.height / media.height];
  const scale = (look.fit === "whole" ? Math.min(across, down) : Math.max(across, down)) * look.zoom;
  const width = media.width * scale, height = media.height * scale;
  return { x: ((box.width - width) * look.x) / 100 + 0, y: ((box.height - height) * look.y) / 100 + 0, width, height };
}

/** Moves the picture with the pointer. */
export function pan(look: Look, by: { dx: number; dy: number }, box: Size, media: Size): Pick<Look, "x" | "y"> {
  const { width, height } = placeBox(media, box, look);
  const move = (at: number, distance: number, room: number) => (Math.abs(room) < 0.5 ? at : Math.min(100, Math.max(0, at + (distance / room) * 100)));
  return { x: move(look.x, by.dx, box.width - width), y: move(look.y, by.dy, box.height - height) };
}

/** How many times larger than its own size the picture is shown. Above 1 it has to be enlarged. */
export const enlargement = (media: Size, screen: Size, look: Look) => placeBox(media, screen, look).width / media.width;

// ---- colours ----

const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const hexOf = (rgb: number[]) => "#" + rgb.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("");
/** `top` laid over `under`; `solid` is 0 to 1. */
export function blend(top: string, under: string, solid: number): string {
  const [a, b] = [parts(top), parts(under)];
  return hexOf(a.map((c, i) => c * solid + b[i] * (1 - solid)));
}
const grey = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The picture's own colours, and how bright and dark it gets, from a small copy's pixels. */
export function readColours(pixels: Uint8ClampedArray): Pick<Backdrop, "tint" | "palette" | "bright" | "dark"> {
  const sum = [0, 0, 0], light: number[] = [];
  const groups = new Map<number, { sum: number[]; weight: number }>();
  let weight = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const strength = 1 + ((Math.max(...rgb) - Math.min(...rgb)) / 255) ** 2 * 60;
    // Colours a few shades apart count as one.
    const key = (rgb[0] >> 6) * 16 + (rgb[1] >> 6) * 4 + (rgb[2] >> 6);
    const group = groups.get(key) ?? { sum: [0, 0, 0], weight: 0 };
    rgb.forEach((c, n) => { sum[n] += c * strength; group.sum[n] += c * strength; });
    weight += strength;
    group.weight += strength;
    groups.set(key, group);
    light.push(grey(rgb));
  }
  if (!light.length) return { tint: "#4a5058", palette: [], bright: 255, dark: 0 };
  light.sort((a, b) => a - b);
  const at = (share: number) => Math.round(light[Math.floor((light.length - 1) * share)]);
  const palette: string[] = [];
  for (const g of [...groups.values()].sort((a, b) => b.weight - a.weight)) {
    const colour = g.sum.map((c) => c / g.weight);
    if (palette.every((p) => Math.hypot(...parts(p).map((c, n) => c - colour[n])) > 70)) palette.push(hexOf(colour));
    if (palette.length === 5) break;
  }
  return { tint: hexOf(sum.map((c) => c / weight)), palette, bright: at(0.97), dark: at(0.03) };
}

/** The same brightness and contrast the painter applies (lib/backdropPaint.ts), for one grey from 0 to 255. */
export function graded(value: number, look: Pick<Look, "light" | "contrast">): number {
  const lit = ((value / 255) ** 2.2 * 2 ** ((look.light / 100) * 1.4)) ** (1 / 2.2);
  return Math.min(1, Math.max(0, (lit - 0.5) * (1 + (look.contrast / 100) * 0.7) + 0.5)) * 255;
}

// Mid greys on which the words still have a contrast of 4.5: the lightest for light words, the darkest for dark ones.
const LIGHTEST = 109, DARKEST = 134;

/** Everything the page itself needs: the colours of the glass, and how solid it has to be for the words. */
export function pageLook(item: Backdrop) {
  const { look } = item;
  const dark = look.tone === "dark", dim = look.dim / 100;
  const accent = look.accent || item.tint;
  // The accent as a tint for glass: kept deep on dark glass and pale on light glass, so words never lose their ground.
  const level = grey(parts(accent)) || 1;
  const deep = dark ? hexOf(parts(accent).map((c) => c * Math.min(1, 62 / level))) : blend(accent, "#ffffff", Math.min(1, 45 / Math.max(1, 255 - level)));
  const amount = (look.glassTint / 100) * 0.85;
  const paper = blend(deep, dark ? "#141416" : "#faf9f7", amount);
  const veil = dark ? 0 : 255;
  const under = (v: number) => graded(v, look) * (1 - dim) + veil * dim;
  const [darkest, brightest] = [under(item.dark), under(item.bright)];
  const ground = grey(parts(paper));
  const needed = dark ? (brightest > LIGHTEST ? (brightest - LIGHTEST) / (brightest - ground) : 0) : (darkest < DARKEST ? (DARKEST - darkest) / (ground - darkest) : 0);
  const solid = (seeThrough: number) => Math.round(Math.min(1, Math.max(1 - seeThrough * 0.0094, needed && needed + 0.012)) * 1000) / 10;
  return { accent: readableOn(accent, paper, dark ? 6 : 4.5), deep, amount, paper, solid: solid(look.glass), sideSolid: solid(look.side), darkest, brightest };
}

/** The colour the picture fades into. */
export const edgeColour = (item: Backdrop) => blend(pageLook(item).deep, item.look.tone === "dark" ? "#0b0b0d" : "#f8f7f4", 0.35);

/** What styles/backdrop.css builds the theme from. */
export function pageVars(item: Backdrop): Record<string, string> {
  const { look } = item, page = pageLook(item);
  const dark = look.tone === "dark", ink = dark ? "255 255 255" : "0 0 0", line = look.lines / 100;
  const lines = (at: number) => `rgb(${ink} / ${Math.round(at * line * 1000) / 1000})`;
  const shade = look.shadow / 100;
  return {
    "--bd-tint": page.deep, "--bd-mix": `${Math.round(page.amount * 1000) / 10}%`, "--bd-accent": page.accent,
    "--bd-solid": `${page.solid}%`, "--bd-side": `${page.sideSolid}%`,
    "--bd-line-1": lines(dark ? 0.17 : 0.18), "--bd-line-2": lines(dark ? 0.3 : 0.35), "--bd-line-3": lines(dark ? 0.7 : 0.85),
    "--bd-shadow": shade ? `0 1px ${Math.round(2 + shade * 6)}px rgb(${dark ? "0 0 0" : "255 255 255"} / ${Math.round((0.35 + shade * 0.6) * 100) / 100})` : "none",
  };
}

/** A good starting point for this picture. */
export function autoLook(item: Pick<Backdrop, "bright" | "dark">): Partial<Look> {
  const range = item.bright - item.dark;
  return {
    ...PLAIN, dim: item.bright > 215 ? 38 : item.bright > 160 ? 28 : item.bright > 100 ? 18 : 8,
    light: item.bright < 90 ? 18 : 0, contrast: range < 110 ? 14 : 0, sharp: 35, glass: 48, side: 60,
  };
}

// ---- links ----

const asLink = (text: string) => {
  const whole = /^(www\.|([a-z]{2}\.)?pinterest\.|pin\.it\/)\S+$/i.test(text) ? `https://${text}` : text;
  return /^https:\/\/[^\s<>"]+$/i.test(whole) ? whole : null;
};
/** Links in something pasted, best first. */
export function linksFrom({ text, html }: { text: string; html: string }): string[] {
  const shown = /<img\b[^>]*?\ssrc="([^"]+)"/i.exec(html)?.[1].replace(/&amp;/g, "&");
  return [asLink(text.trim()), shown ? asLink(shown) : null].filter((l): l is string => l !== null);
}
