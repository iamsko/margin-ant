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

test("a saved interruption ends the current interval and schedules the remainder next", () => {
  const broken = { ...routine, blocks: [...routine.blocks,
    { id: "break", day0: 1, day1: 1, start: 600, end: 630, label: "Walk", category: "fun" },
  ] };
  const morning = routineMoment(broken, new Date(2026, 11, 1, 9, 40), true);
  assert.equal(morning.now?.until, "10:00");
  assert.equal(morning.next?.name, "Walk");
  const walk = routineMoment(broken, new Date(2026, 11, 1, 10, 10), true);
  assert.equal(walk.now?.name, "Walk");
  assert.equal(walk.next?.name, "Work");
  assert.equal(walk.next?.wait, 20);
  assert.equal(broken.blocks[0].end, 17 * 60);
});
