// Loose-file mods: rooms built on their own (scripts/mods.mjs) into %APPDATA%\MarginAnt\mods\<id>\mod.js.
// They are read once before the app starts, so the room menu, Settings and the command palette list
// them like built-in mods. A rebuilt mod is swapped in place while the app keeps running.
import type { ComponentType } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Puzzle, type LucideIcon } from "lucide-react";
import type { ModManifest, ModRoomProps } from "./defineMod";

/** What a loose-file mod's `export default` holds. */
type LooseExport = {
  id?: string;
  name?: string;
  wordmark?: readonly [string, string];
  icon?: LucideIcon;
  about?: string;
  keywords?: string;
  order?: number;
  Room?: ComponentType<ModRoomProps>;
};

type Loose = { id: string; code: string };

const rooms = new Map<string, ComponentType<ModRoomProps>>();
const codes = new Map<string, string>();
const manifests: ModManifest[] = [];
const failed: { id: string; error: string }[] = [];
export const UPDATED = "marginant:loose-mod-updated";

async function importCode(id: string, code: string): Promise<LooseExport> {
  const url = URL.createObjectURL(new Blob([code, `\n//# sourceURL=mods/${id}/mod.js`], { type: "text/javascript" }));
  try {
    const module = await import(/* @vite-ignore */ url) as { default?: LooseExport };
    const value = module.default;
    if (!value?.Room || typeof value.name !== "string") throw new Error("mod.js must `export default` a mod with a name and a Room.");
    return value;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function manifestFor(id: string, value: LooseExport): ModManifest {
  return {
    id,
    name: value.name!,
    wordmark: value.wordmark,
    icon: value.icon ?? Puzzle,
    about: value.about ?? "A mod of your own.",
    keywords: value.keywords ?? "",
    order: value.order ?? 200,
    defaultOn: true,
    // Always the newest copy, so a rebuilt mod opens with its new code.
    load: async () => rooms.get(id)!,
  };
}

async function readAll(): Promise<Loose[]> {
  if (!isTauri()) return [];
  return invoke<Loose[]>("loose_mods").catch(() => []);
}

/** Called once, before the app loads. */
export async function loadLooseMods() {
  for (const { id, code } of await readAll()) {
    codes.set(id, code);
    try {
      const value = await importCode(id, code);
      rooms.set(id, value.Room!);
      manifests.push(manifestFor(id, value));
    } catch (error) {
      failed.push({ id, error: String(error) });
      console.error(`Mod ${id} couldn't load:`, error);
    }
  }
}

export const looseManifests = (): readonly ModManifest[] => manifests;
export const looseFailures = (): readonly { id: string; error: string }[] => failed;
export const looseStamp = (): Promise<string> => isTauri() ? invoke<string>("loose_mods_stamp").catch(() => "") : Promise.resolve("");

/**
 * Reads the mods again after a change on disk. Rooms already listed are swapped in place.
 * Returns true when a mod was added or removed, which needs a reload to show in the menus.
 */
export async function refreshLooseMods(): Promise<boolean> {
  const now = await readAll();
  if (now.length !== codes.size || now.some(m => !codes.has(m.id))) return true;
  for (const { id, code } of now) {
    if (codes.get(id) === code) continue;
    codes.set(id, code);
    // A mod that failed when the app started has no place in the menus yet.
    if (!rooms.has(id)) return true;
    try {
      const value = await importCode(id, code);
      rooms.set(id, value.Room!);
      window.dispatchEvent(new CustomEvent(UPDATED, { detail: id }));
    } catch (error) {
      console.error(`Mod ${id} couldn't reload:`, error);
    }
  }
  return false;
}
