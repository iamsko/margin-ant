// What a loose-file mod can import from the app. Matches src/mods/modApi.ts.
declare module "@marginant/mod" {
  export type ModRoomProps = import("../src/mods/defineMod").ModRoomProps;
  export const version: number;
  export const useModDocument: typeof import("../src/mods/modStore").useModDocument;
  export const loadMod: typeof import("../src/mods/modStore").loadMod;
  export const storeMod: typeof import("../src/mods/modStore").storeMod;
  export const modOn: typeof import("../src/mods/modStore").modOn;
  export const makeId: typeof import("../src/mods/modStore").makeId;
  export const invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  export const isApp: () => boolean;
  export const flushEditors: typeof import("../src/lib/windowCloseSave").flushEditors;
}
