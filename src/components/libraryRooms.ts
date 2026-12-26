// Shared by the main navigation, room picker, palette and saved page.
// The rooms come from the mod list (src/mods/registry.ts); "spaces" is the home gallery.
import { MODS } from "../mods/registry.ts";

export type LibraryRoom = string;
export type RoomMod = string;
export type EnabledRooms = Record<RoomMod, boolean>;

export const ROOM_ORDER: readonly LibraryRoom[] = ["spaces", ...MODS.map(m => m.id)];
export const isDocumentRoom = (id: string): id is "pdf" | "writer" => id === "pdf" || id === "writer";
export const ROOM_PREFERENCE = "folio.library.room";
export const ROOM_NAMES: Readonly<Record<LibraryRoom, string>> = {
  spaces: "Spaces",
  ...Object.fromEntries(MODS.map(m => [m.id, m.name])),
};

const defaults: EnabledRooms = Object.fromEntries(MODS.map(m => [m.id, m.defaultOn]));
type Preferences = Pick<Storage, "getItem">;
export const modPreference = (id: RoomMod) => "folio." + id + "-mod";

export function readEnabledRooms(storage?: Preferences): EnabledRooms {
  try {
    const enabled = { ...defaults };
    for (const id of ROOM_ORDER) {
      if (id === "spaces") continue;
      const value = (storage ?? localStorage).getItem(modPreference(id));
      if (value === "on" || value === "off") enabled[id] = value === "on";
    }
    return enabled;
  } catch {
    return { ...defaults };
  }
}

export function savedLibraryRoom(storage?: Preferences): LibraryRoom {
  try {
    const saved = (storage ?? localStorage).getItem(ROOM_PREFERENCE);
    const room = ROOM_ORDER.find(id => id === saved);
    if (room && room !== "spaces" && readEnabledRooms(storage)[room]) return room;
  } catch { /* The gallery is always available. */ }
  return "spaces";
}
