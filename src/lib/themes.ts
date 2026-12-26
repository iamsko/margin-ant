// The eight themes the app can wear. Every colour lives in styles/themes.css; this file names them, remembers the choice
// and puts it on the page.
import type { ThemeMode } from "../types";
import { currentBackdrop, parseBackdrops } from "./backdrop.ts";

export type Scheme = "light" | "dark";
export type ThemeInfo = { id: ThemeMode; name: string; detail: string; scheme: Scheme; sample: { ground: string; paper: string; ink: string; accent: string; rail: string } };

export const THEMES: ThemeInfo[] = [
  { id: "stone", name: "Stone", detail: "Quiet river-stone grey: not white, not cream, not dark. Calm ink and a deep slate accent, built for long focus.", scheme: "light", sample: { ground: "#d9dcd8", paper: "#e5e7e3", ink: "#1c211f", accent: "#3b5a60", rail: "#ced2cd" } },
  { id: "linen", name: "Linen", detail: "Warm unbleached paper, soft ink, and muted mineral sage.", scheme: "light", sample: { ground: "#f2ede3", paper: "#f9f6ef", ink: "#26221d", accent: "#476258", rail: "#e7e0d2" } },
  { id: "studio", name: "Studio", detail: "Gallery chalk and stone, quiet and precise with muted slate.", scheme: "light", sample: { ground: "#f7f7f5", paper: "#fdfdfc", ink: "#1d1d1f", accent: "#3d526b", rail: "#ededeb" } },
  { id: "vellum", name: "Vellum", detail: "Linen with the lamp turned down: dim warm paper, soft ink, easy on tired eyes.", scheme: "light", sample: { ground: "#d9d2c4", paper: "#e2dbce", ink: "#2b2621", accent: "#445e54", rail: "#cec6b5" } },
  { id: "dusk", name: "Dusk", detail: "Deep plum-umber paper with desaturated clay-rose accents.", scheme: "dark", sample: { ground: "#1b171f", paper: "#231e29", ink: "#efeae6", accent: "#cfa391", rail: "#16131a" } },
  { id: "graphite", name: "Graphite", detail: "Matte charcoal with warm bone type and quiet pewter.", scheme: "dark", sample: { ground: "#18191b", paper: "#1f2023", ink: "#e8e7e4", accent: "#8fa3b8", rail: "#151618" } },
  { id: "obsidian", name: "Obsidian", detail: "Archival ink-black with crisp hairlines and brushed sage.", scheme: "dark", sample: { ground: "#09090a", paper: "#101012", ink: "#eae9e6", accent: "#8ea89f", rail: "#060607" } },
  { id: "picture", name: "Your picture", detail: "Any picture or video behind the whole app, seen through glass.", scheme: "dark", sample: { ground: "#2c3440", paper: "#39424f", ink: "#f3f2ef", accent: "#a9bdd6", rail: "#222833" } },
];

export const DEFAULT_THEME: ThemeMode = "linen";
const KEY = "marginant.theme";

/** The themes this app used to have, and the one that replaces each. */
const LEGACY: Record<string, ThemeMode> = {
  warm: "linen", sage: "linen", rose: "linen",
  light: "studio", sky: "studio",
  dark: "graphite", glass: "graphite",
  midnight: "obsidian", ember: "dusk",
};

/** Any saved or typed theme name, as one of today's themes. */
export function themeFrom(name: unknown): ThemeMode {
  const id = typeof name === "string" ? name.trim().toLowerCase() : "";
  return THEMES.find(t => t.id === id)?.id ?? LEGACY[id] ?? DEFAULT_THEME;
}

export const themeInfo = (id: ThemeMode): ThemeInfo => THEMES.find(t => t.id === id) ?? THEMES[0];

/** The theme this window last wore, or null if it never chose one. Read before the page paints. */
export function savedTheme(): ThemeMode | null {
  try { const v = localStorage.getItem(KEY); return v ? themeFrom(v) : null; } catch { return null; }
}

const PICKED = "marginant:theme-picked";
/** Changes the theme from anywhere on the page. The app keeps the choice; a note in its own window only wears it. */
export function pickTheme(id: ThemeMode) {
  if (window.dispatchEvent(new CustomEvent(PICKED, { detail: id, cancelable: true }))) applyTheme(document.documentElement, id);
}
export function onThemePicked(take: (id: ThemeMode) => void) {
  const listen = (event: Event) => { event.preventDefault(); take((event as CustomEvent<ThemeMode>).detail); };
  window.addEventListener(PICKED, listen);
  return () => window.removeEventListener(PICKED, listen);
}

export const BACKDROP_KEY = "marginant.backdrop";
/** "Your picture" can be dark or light glass; every other theme is one or the other. */
export function schemeOf(id: ThemeMode): Scheme {
  if (id !== "picture") return themeInfo(id).scheme;
  try { return currentBackdrop(parseBackdrops(localStorage.getItem(BACKDROP_KEY)))?.look.tone ?? "dark"; } catch { return "dark"; }
}

/** Puts a theme on the page and remembers it for the next start. */
export function applyTheme(root: HTMLElement, id: ThemeMode) {
  const { id: name } = themeInfo(id), scheme = schemeOf(id);
  root.setAttribute("data-theme", name);
  root.setAttribute("data-scheme", scheme);
  root.style.colorScheme = scheme;
  try { localStorage.setItem(KEY, name); } catch { /* it is still saved with the app's own state */ }
}
