const KEY = "folio.glass-solid";

/** How solid the glass window is, from 0 (most see-through) to 90 percent. */
export function glassSolid(): number {
  const saved = Number(localStorage.getItem(KEY));
  return Number.isFinite(saved) ? Math.min(90, Math.max(0, saved)) : 0;
}

export function applyGlassSolid(percent: number = glassSolid()): void {
  localStorage.setItem(KEY, String(percent));
  document.documentElement.style.setProperty("--glass-solid", String(percent / 100));
}
