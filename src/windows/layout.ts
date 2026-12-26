// Pure maths for laying windows out side by side. No Tauri here, so it can be tested.
export type Rect = { x: number; y: number; w: number; h: number };

/** A detached window opens on the launching monitor. Tauri reports its work area in
 * physical pixels but expects logical pixels in the window creation options. */
export function itemWindowBounds(area?: Rect, scaleFactor = 1) {
  const defaults = { width: 760, height: 820, minWidth: 360, minHeight: 320 };
  if (!area || area.w <= 0 || area.h <= 0) return { ...defaults, center: true };
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const fit = (pixels: number, preferred: number, minimum: number) => {
    const available = Math.max(1, Math.floor(pixels / scale));
    // Leave 16 logical pixels on each side where space permits.
    return Math.min(available, preferred, Math.max(minimum, available - 32));
  };
  const width = fit(area.w, defaults.width, defaults.minWidth);
  const height = fit(area.h, defaults.height, defaults.minHeight);
  return {
    width, height,
    minWidth: Math.min(defaults.minWidth, width),
    minHeight: Math.min(defaults.minHeight, height),
    x: (area.x + area.w / 2) / scale - width / 2,
    y: (area.y + area.h / 2) / scale - height / 2,
  };
}

/** Where each window goes for a layout of n (2, 3 or 4) inside the screen's work area (taskbar left out). */
export function layoutRects(n: 2 | 3 | 4, area: Rect): Rect[] {
  const { x, y, w, h } = area;
  if (n === 4) {
    const hw = Math.floor(w / 2), hh = Math.floor(h / 2);
    return [
      { x, y, w: hw, h: hh }, { x: x + hw, y, w: w - hw, h: hh },
      { x, y: y + hh, w: hw, h: h - hh }, { x: x + hw, y: y + hh, w: w - hw, h: h - hh },
    ];
  }
  const cols = n, cw = Math.floor(w / cols);
  return Array.from({ length: cols }, (_, i) => ({ x: x + i * cw, y, w: i === cols - 1 ? w - cw * i : cw, h }));
}
