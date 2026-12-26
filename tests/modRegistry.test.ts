import { test } from "node:test";
import assert from "node:assert/strict";
import { MODS, modById } from "../src/mods/registry.ts";
import { ROOM_NAMES, ROOM_ORDER, readEnabledRooms } from "../src/components/libraryRooms.ts";

test("every mod has a unique name the core will accept for its saved data", () => {
  const ids = MODS.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z][a-z0-9-]{0,31}$/, id);
  assert.ok(!ids.includes("spaces") && !ids.includes("notes") && !ids.includes("settings"), "reserved page names");
});

test("the room menu, names and defaults all come from the mod list", () => {
  assert.deepEqual(ROOM_ORDER, ["spaces", ...MODS.map(m => m.id)]);
  for (const m of MODS) {
    assert.equal(ROOM_NAMES[m.id], m.name);
    assert.equal(modById(m.id), m);
    assert.equal(typeof m.load, "function");
    assert.ok(m.about.endsWith("."), m.id + " about ends with a full stop");
  }
  const fresh = readEnabledRooms({ getItem: () => null });
  assert.deepEqual(Object.keys(fresh).sort(), MODS.map(m => m.id).sort());
});

test("existing rooms keep their ids, so saved data and settings still match", () => {
  for (const id of ["calendar", "focus", "reading", "pdf", "writer", "agent", "skills", "crm"]) assert.ok(modById(id), id);
});
