import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ROOM_NAMES, ROOM_ORDER, ROOM_PREFERENCE, modPreference, readEnabledRooms, savedLibraryRoom,
} from "../src/components/libraryRooms.ts";
import { EMPTY_DESK, addWindow, applyPreset, parseDesk } from "../src/windows/desk.ts";

const storage = (items: Record<string, string>) => ({ getItem: (key: string) => items[key] ?? null });

test("PDF and Writer are separate default rooms and honor their own settings on restart", () => {
  const prefs: Record<string, string> = { "folio.calendar-mod": "off", "folio.reading-mod": "on" };
  const store = storage(prefs);
  const enabled = readEnabledRooms(store);
  assert.deepEqual(ROOM_ORDER.filter(id => id === "pdf" || id === "writer").map(id => ROOM_NAMES[id]), ["PDF", "Writer"]);
  assert.equal(enabled.pdf && enabled.writer, true);
  assert.equal(enabled.calendar, false);
  assert.equal(enabled.reading, true);
  for (const id of ["pdf", "writer"] as const) {
    prefs[ROOM_PREFERENCE] = id;
    assert.equal(savedLibraryRoom(store), id);
    prefs[modPreference(id)] = "off";
    assert.equal(savedLibraryRoom(store), "spaces");
    assert.equal(readEnabledRooms(store)[id === "pdf" ? "writer" : "pdf"], true);
    prefs[modPreference(id)] = "on";
    assert.equal(savedLibraryRoom(store), id);
  }
});

test("missing or inaccessible room preferences use the default rooms and gallery", () => {
  const blocked = { getItem(): never { throw new Error("Storage unavailable"); } };
  assert.equal(savedLibraryRoom(blocked), "spaces");
  assert.equal(savedLibraryRoom(storage({ [ROOM_PREFERENCE]: "not-a-room" })), "spaces");
  assert.deepEqual(readEnabledRooms(blocked), readEnabledRooms(storage({})));
  assert.equal(readEnabledRooms(blocked).reading, false);
});

test("a split saved with PDF and Writer restores both rooms with their own panes", () => {
  const pdf = { kind: "room", id: "pdf" } as const;
  const writer = { kind: "room", id: "writer" } as const;
  const desk = applyPreset(addWindow(addWindow(EMPTY_DESK, pdf, "p"), writer, "w"), 3);
  const restored = parseDesk(JSON.stringify(desk));
  assert.deepEqual(restored.layout, desk.layout);
  assert.deepEqual(restored.wins.map(w => [w.id, w.choice]), [["p", pdf], ["w", writer]]);
});
