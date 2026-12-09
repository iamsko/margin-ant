// The five themes the app can wear. Every colour lives in styles/themes.css; this file names them, remembers the choice
// and puts it on the page.
import type { ThemeMode } from "../types";

export type Scheme = "light" | "dark";
export type ThemeInfo = { id: ThemeMode; name: string; detail: string; scheme: Scheme; sample: { ground: string; paper: string; ink: string; accent: string; rail: string } };

export const THEMES: ThemeInfo[] = [
  { id: "linen", name: "Linen", detail: "Comfortable. Warm paper and soft ink, easy on the eyes all day.", scheme: "light", sample: { ground: "#f3eee3", paper: "#faf6ee", ink: "#2b2620", accent: "#3d6a5c", rail: "#e8e1d2" } },
  { id: "studio", name: "Studio", detail: "Clean. White, neutral and precise, with one blue.", scheme: "light", sample: { ground: "#ffffff", paper: "#ffffff", ink: "#18181a", accent: "#2456d4", rail: "#f4f4f3" } },
  { id: "dusk", name: "Dusk", detail: "Fashionable. Aubergine ink with a rose-gold light.", scheme: "dark", sample: { ground: "#1c1722", paper: "#251e2d", ink: "#f4eef8", accent: "#f1b69c", rail: "#16111b" } },
  { id: "graphite", name: "Graphite", detail: "Minimal. Quiet charcoal with soft white type.", scheme: "dark", sample: { ground: "#191a1c", paper: "#202225", ink: "#ececee", accent: "#8aadf3", rail: "#151617" } },
  { id: "obsidian", name: "Obsidian", detail: "Very dark. True black with thin lines and a cool light.", scheme: "dark", sample: { ground: "#050506", paper: "#0c0c0e", ink: "#f1f1f3", accent: "#6fe0cb", rail: "#000000" } },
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

/** Any saved or typed theme name, as one of today's five. */
export function themeFrom(name: unknown): ThemeMode {
  const id = typeof name === "string" ? name.trim().toLowerCase() : "";
  return THEMES.find(t => t.id === id)?.id ?? LEGACY[id] ?? DEFAULT_THEME;
}

export const themeInfo = (id: ThemeMode): ThemeInfo => THEMES.find(t => t.id === id) ?? THEMES[0];

/** The theme this window last wore, or null if it never chose one. Read before the page paints. */
export function savedTheme(): ThemeMode | null {
  try { const v = localStorage.getItem(KEY); return v ? themeFrom(v) : null; } catch { return null; }
}

/** Puts a theme on the page and remembers it for the next start. */
export function applyTheme(root: HTMLElement, id: ThemeMode) {
  const info = themeInfo(id);
  root.setAttribute("data-theme", info.id);
  root.setAttribute("data-scheme", info.scheme);
  root.style.colorScheme = info.scheme;
  try { localStorage.setItem(KEY, info.id); } catch { /* it is still saved with the app's own state */ }
}
