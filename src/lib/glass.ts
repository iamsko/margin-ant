import { invoke, isTauri } from "@tauri-apps/api/core";

// The glass theme: how solid the window is, and whether what is behind it is blurred.
const SOLID = "folio.glass-solid";
const BLUR = "folio.glass-blur";
const within = (percent: number) => (Number.isFinite(percent) ? Math.min(90, Math.max(0, percent)) : 0);

/** Only Windows lets an app blur whatever sits behind its window. */
export function canBlur(userAgent: string = navigator.userAgent): boolean {
  return /Windows/i.test(userAgent);
}

/** How solid the glass window is, from 0 (most see-through) to 90 percent. */
export function glassSolid(): number {
  return within(Number(localStorage.getItem(SOLID)));
}

export function saveGlassSolid(percent: number): void {
  localStorage.setItem(SOLID, String(within(percent)));
}

export function glassBlur(): boolean {
  return localStorage.getItem(BLUR) !== "off";
}

export function saveGlassBlur(on: boolean): void {
  localStorage.setItem(BLUR, on ? "on" : "off");
}

export function applyGlassSolid(percent: number = glassSolid()): void {
  saveGlassSolid(percent);
  document.documentElement.style.setProperty("--glass-solid", String(glassSolid() / 100));
}

/** Tells the window whether the glass theme is on, and whether to blur. */
export function applyGlassWindow(enabled: boolean): void {
  if (isTauri()) void invoke("set_glass_opacity", { enabled, blur: glassBlur() }).catch(console.warn);
}
