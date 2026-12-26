// What the app offers loose-file mods, as `import { ... } from "@marginant/mod"`.
// Keep it small and stable: mods built against it should keep working after app updates.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { loadMod, makeId, modOn, storeMod, useModDocument } from "./modStore";
import { defineMod } from "./defineMod";
import { flushEditors } from "../lib/windowCloseSave";

export const modApi = {
  version: 1,
  defineMod,
  /** A mod's own saved document, with saving shortly after each change and an Undo toast. */
  useModDocument,
  loadMod,
  storeMod,
  modOn,
  makeId,
  /** Calls the app's core. For what the simple helpers above do not cover. */
  invoke: (command: string, args?: Record<string, unknown>) => isTauri() ? invoke(command, args) : Promise.reject(new Error("Only in the app.")),
  isApp: isTauri,
  flushEditors,
};
