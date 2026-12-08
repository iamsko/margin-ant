// The weekly Routine timetable: rows, labels, keeping blocks on the grid, and reading saves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_MIN, LATEST, STARTERS, WEEK_MIN, blockBox, boxTimes, categoryMinutes, cellsToBoxes, copyToDay, dayScore, dragBox, exampleBlocks, explodeDays, fitBlock, nextSlot, paintCells, readRoutine, rows, slotAt, timeLabel, twinOn, unplannedMinutes, weekMinute, weekProgress } from "../src/calendar/routineModel.ts";

const grid = { from: 7 * 60 + 30, to: 22 * 60, step: 30 as const };

test("rows run from the first to the last time in steps", () => {
  const r = rows(grid);
  assert.equal(r[0], 450);
  assert.equal(r.length, 29);
  assert.equal(timeLabel(450), "7:30 AM");
  assert.equal(timeLabel(13 * 60), "1:00 PM");
  assert.equal(timeLabel(13 * 60, true), "13:00");
});

test("blocks snap to the grid, stay inside it, and keep their days in order", () => {
  const b = fitBlock({ id: "a", day0: 4, day1: 1, start: 8 * 60 + 10, end: 8 * 60 + 12, label: "", category: "work" }, grid);
  assert.deepEqual([b.day0, b.day1, b.start, b.end], [1, 4, 8 * 60, 8 * 60 + 30]);
  const late = fitBlock({ id: "b", day0: 0, day1: 0, start: 23 * 60, end: 24 * 60, label: "", category: "work" }, grid);
  assert.deepEqual([late.start, late.end], [21 * 60 + 30, 22 * 60]);
});

test("a saved routine opens with defaults for anything missing", () => {
  const r = readRoutine({ title: "Week", blocks: exampleBlocks() });
  assert.equal(r.title, "Week");
  assert.equal(r.step, 30);
  assert.ok(r.categories.some(c => c.name === "Work"));
  assert.ok(r.blocks.length > 10);
  assert.equal(readRoutine(null).blocks.length, 0);
});

test("moving keeps a block's size and keeps it whole on the grid", () => {
  const o = { d0: 0, d1: 4, r0: 2, r1: 9 };
  assert.deepEqual(dragBox("move", o, { col: 1.2, row: 3.4 }, { col: 2.3, row: 5.6 }, 29), { d0: 1, d1: 5, r0: 4, r1: 11 });
  assert.deepEqual(dragBox("move", o, { col: 0, row: 0 }, { col: 9, row: 99 }, 29), { d0: 2, d1: 6, r0: 22, r1: 29 });
  assert.deepEqual(dragBox("move", o, { col: 3, row: 3 }, { col: -5, row: -9 }, 29), { d0: 0, d1: 4, r0: 0, r1: 7 });
});

test("pulling an edge stretches to the nearest line and never turns the block inside out", () => {
  const o = { d0: 2, d1: 3, r0: 4, r1: 6 };
  assert.deepEqual(dragBox("s", o, { col: 0, row: 0 }, { col: 0, row: 9.4 }, 29), { ...o, r1: 9 });
  assert.deepEqual(dragBox("s", o, { col: 0, row: 0 }, { col: 0, row: 1 }, 29), { ...o, r1: 5 });
  assert.deepEqual(dragBox("n", o, { col: 0, row: 0 }, { col: 0, row: 1.6 }, 29), { ...o, r0: 2 });
  assert.deepEqual(dragBox("n", o, { col: 0, row: 0 }, { col: 0, row: 20 }, 29), { ...o, r0: 5 });
  assert.deepEqual(dragBox("e", o, { col: 0, row: 0 }, { col: 5.9, row: 0 }, 29), { ...o, d1: 5 });
  assert.deepEqual(dragBox("w", o, { col: 0, row: 0 }, { col: 6, row: 0 }, 29), { ...o, d0: 3 });
});

test("making a block works in any direction from the pressed square", () => {
  const pressed = { d0: 4, d1: 4, r0: 10, r1: 11 };
  assert.deepEqual(dragBox("make", pressed, { col: 4.5, row: 10.5 }, { col: 1.2, row: 6.7 }, 29), { d0: 1, d1: 4, r0: 6, r1: 11 });
  assert.deepEqual(dragBox("make", pressed, { col: 4.5, row: 10.5 }, { col: 30, row: 50 }, 29), { d0: 4, d1: 6, r0: 10, r1: 29 });
});

test("a block's grid place and its times convert both ways", () => {
  const b = { id: "x", day0: 1, day1: 3, start: 8 * 60 + 30, end: 12 * 60, label: "", category: "work" };
  const box = blockBox(b, grid);
  assert.deepEqual(box, { d0: 1, d1: 3, r0: 2, r1: 9 });
  assert.deepEqual(boxTimes(box, grid), { day0: 1, day1: 3, start: b.start, end: b.end });
});

const blk = (id: string, day0: number, day1: number, start: number, end: number, category = "work") =>
  ({ id, day0, day1, start, end, label: id, category });

test("the block happening now and the next one, wrapping round the week and past midnight", () => {
  const r = { blocks: [blk("work", 0, 4, 9 * 60, 17 * 60), blk("lunch", 0, 4, 12 * 60, 13 * 60, "meals"), blk("late", 6, 6, 22 * 60, 26 * 60, "fun")] };
  // Monday 12:30: lunch is drawn on top of work.
  const now = slotAt(r, 12 * 60 + 30)!;
  assert.equal(now.slot.block.id, "lunch");
  assert.equal(now.left, 30);
  assert.equal(nextSlot(r, 12 * 60 + 30)!.slot.block.id, "work"); // Tuesday 9:00 comes before Tuesday lunch
  // Monday 1:00 AM still belongs to Sunday's late block.
  assert.equal(slotAt(r, 60)!.slot.block.id, "late");
  // Friday 18:00: next is Sunday 22:00.
  const next = nextSlot(r, 4 * DAY_MIN + 18 * 60)!;
  assert.equal(next.slot.block.id, "late");
  assert.equal(next.wait, 2 * DAY_MIN + 4 * 60);
  assert.equal(weekMinute(new Date(2026, 11, 1, 10, 0)), 1 * DAY_MIN + 600); // a Tuesday
});

test("hours by category and the unplanned rest of the week's 168 hours", () => {
  const r = { blocks: [blk("w", 0, 4, 9 * 60, 17 * 60), blk("l", 0, 4, 12 * 60, 13 * 60, "meals")] };
  assert.deepEqual(categoryMinutes(r), { work: 40 * 60, meals: 5 * 60 });
  assert.equal(unplannedMinutes(r), WEEK_MIN - 40 * 60);
  assert.deepEqual(dayScore(r, 0, ["l"]), { planned: 9 * 60, done: 60 });
  assert.deepEqual(weekProgress(r, [["w"], [], [], [], [], [], []]).work, { planned: 2400, done: 480 });
});

test("painted squares become few rectangles", () => {
  const boxes = cellsToBoxes(["0,2", "0,3", "1,2", "1,3", "2,2", "4,7", "4,9"]);
  assert.deepEqual(boxes, [{ d0: 2, d1: 2, r0: 2, r1: 3 }, { d0: 0, d1: 1, r0: 2, r1: 4 }, { d0: 4, d1: 4, r0: 7, r1: 8 }, { d0: 4, d1: 4, r0: 9, r1: 10 }]
    .sort((a, b) => a.r0 - b.r0 || a.r1 - b.r1 || a.d0 - b.d0));
});

test("painting over a block splits it, rubbing out removes squares", () => {
  const base = { ...readRoutine(null), blocks: [blk("w", 0, 0, 450, 450 + 4 * 30)] }; // rows 0–3 on Monday
  let n = 0;
  const id = () => `n${++n}`;
  const painted = paintCells(base, new Set(["0,1"]), "meals", id);
  const work = painted.filter(b => b.category === "work").map(b => [b.start, b.end]);
  assert.deepEqual(work, [[450, 480], [510, 570]]);
  assert.equal(painted.filter(b => b.category === "meals").length, 1);
  assert.equal(painted[0].id, "w");
  const erased = paintCells(base, new Set(["0,0", "0,1", "0,2", "0,3"]), null, id);
  assert.equal(erased.length, 0);
});

test("ready-made weeks fit their own grid", () => {
  for (const s of STARTERS) {
    const w = s.build();
    assert.ok(w.blocks.length > 5, s.id);
    for (const b of w.blocks) assert.ok(b.start >= w.from && b.end <= w.to && b.end > b.start, `${s.id} ${b.label}`);
  }
  assert.equal(readRoutine({ to: 40 * 60 }).to, LATEST);
});

test("a block across days becomes one block per day, each with its own id", () => {
  const out = explodeDays([{ id: "a", day0: 0, day1: 2, start: 540, end: 1020, label: "Work", category: "work" }]);
  assert.deepEqual(out.map(b => [b.id, b.day0, b.day1]), [["a", 0, 0], ["a~1", 1, 1], ["a~2", 2, 2]]);
  assert.deepEqual(explodeDays(out), out);
});

test("copying a block to another day makes room there and leaves other days alone", () => {
  let n = 0;
  const at = (id: string, day: number, start: number, end: number) => ({ id, day0: day, day1: day, start, end, label: id, category: "work" });
  const out = copyToDay([at("gym", 0, 600, 660), at("long", 1, 540, 720), at("gone", 1, 610, 650), at("other", 2, 600, 660)], "gym", 1, () => `n${++n}`);
  assert.deepEqual(out.filter(b => b.day0 === 1).map(b => [b.label, b.start, b.end]), [["long", 540, 600], ["long", 660, 720], ["gym", 600, 660]]);
  assert.equal(out.filter(b => b.day0 !== 1).length, 2);
  assert.ok(twinOn(out, out[0], 1));
  assert.equal(new Set(out.map(b => b.id)).size, out.length);
});
