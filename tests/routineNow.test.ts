// The routine as seen from outside its sheet: what is on now, what is next, and countdown words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { countdownText, rhythmFor, routineMoment } from "../src/calendar/routineNow.ts";
import { readRoutine } from "../src/calendar/routineModel.ts";

const routine = { ...readRoutine(null), blocks: [
  { id: "w", day0: 0, day1: 4, start: 9 * 60, end: 17 * 60, label: "", category: "work" },
  { id: "d", day0: 0, day1: 6, start: 18 * 60, end: 19 * 60, label: "Dinner", category: "meals" },
] };

test("countdown words read naturally", () => {
  assert.equal(countdownText(0.4), "under a minute");
  assert.equal(countdownText(42), "42 min");
  assert.equal(countdownText(125), "2 h 05 min");
  assert.equal(countdownText(180), "3 h");
  assert.equal(countdownText(1500), "1 day 1 h");
});

test("now and next, named by label or category", () => {
  const tue10 = new Date(2026, 11, 1, 10, 0);
  const m = routineMoment(routine, tue10, false);
  assert.equal(m.now?.name, "Work");
  assert.equal(m.now?.left, 7 * 60);
  assert.equal(m.now?.started, 60);
  assert.equal(m.next?.name, "Dinner");
  const tue17h30 = routineMoment(routine, new Date(2026, 11, 1, 17, 30), false);
  assert.equal(tue17h30.now, null);
  assert.equal(tue17h30.next?.wait, 30);
  assert.equal(rhythmFor(routine.blocks[0], "Work"), "desktime");
  assert.equal(rhythmFor({ ...routine.blocks[0], label: "Deep work" }, "Work"), "ultradian");
  assert.equal(rhythmFor(routine.blocks[1], "Meals"), null);
});
