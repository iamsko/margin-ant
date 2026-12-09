import { invoke, isTauri } from "@tauri-apps/api/core";

/** The old Glass theme made the window see-through. Every theme is solid now; this makes sure the window is too. */
export function clearGlassWindow(): void {
  if (isTauri()) void invoke("set_glass_opacity", { enabled: false, blur: false }).catch(() => undefined);
}
