// The weekly Routine timetable: rows, labels, keeping blocks on the grid, and reading saves.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MIN, LATEST, STARTERS, WEEK_MIN, blockBox, boxTimes, categoryMinutes, cellsToBoxes, copyToDay,
  dayScore, dragBox, exampleBlocks, explodeDays, fitBlock, nextSlot, paintCells, placeRoutineBlock,
  readRoutine, resolveRoutineBlocks, rows, slotAt, timeLabel, twinOn, unplannedMinutes, weekMinute,
  weekProgress, type RoutineBlock,
} from "../src/calendar/routineModel.ts";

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

const spans = (blocks: RoutineBlock[]) => [...blocks]
  .sort((a, b) => a.day0 - b.day0 || a.start - b.start)
  .map(b => [b.label, b.day0, b.start, b.end]);

test("an exact replacement wins permanently and leaves touching blocks alone", () => {
  const before = blk("before", 0, 0, 480, 517);
  const old = blk("old", 0, 0, 517, 599);
  const after = blk("after", 0, 0, 599, 660);
  const replacement = blk("new", 0, 0, 517, 599, "fun");
  const resolved = resolveRoutineBlocks([old, before, after, replacement]);
  assert.deepEqual(spans(resolved), spans([before, replacement, after]));
  const remaining = resolved.filter(b => b.id !== replacement.id);
  assert.deepEqual(spans(resolveRoutineBlocks(remaining)), spans([before, after]));
  assert.equal(slotAt({ blocks: remaining }, 517), null);
  assert.equal(slotAt({ blocks: remaining }, 599)?.slot.block.id, "after");
});

test("a moved block wins over later entries, leaves no duplicate and never restores the cut portions", () => {
  const first = blk("move", 0, 0, 480, 540);
  const moved = { ...first, start: 629, end: 689 };
  const placed = placeRoutineBlock([first, blk("a", 0, 0, 600, 660), blk("b", 0, 0, 660, 720)], moved);
  assert.deepEqual(spans(placed), [["a", 0, 600, 629], ["move", 0, 629, 689], ["b", 0, 689, 720]]);
  assert.deepEqual(placed.filter(b => b.id === first.id), [moved]);
  const again = placeRoutineBlock(placed, first);
  assert.deepEqual(spans(again), [["move", 0, 480, 540], ["a", 0, 600, 629], ["b", 0, 689, 720]]);
  assert.equal(slotAt({ blocks: again }, 660), null);
});

test("an interruption only splits the affected days and all fragment IDs are stable and distinct", () => {
  const input = [blk("daily", 0, 2, 480, 720), blk("daily~1", 1, 2, 502, 543, "meals")];
  const out = resolveRoutineBlocks(input);
  assert.deepEqual(spans(out), [
    ["daily", 0, 480, 720],
    ["daily", 1, 480, 502], ["daily~1", 1, 502, 543], ["daily", 1, 543, 720],
    ["daily", 2, 480, 502], ["daily~1", 2, 502, 543], ["daily", 2, 543, 720],
  ]);
  assert.ok(out.every(b => b.day0 === b.day1 && b.id.length > 0));
  assert.equal(new Set(out.map(b => b.id)).size, out.length);
  assert.deepEqual(resolveRoutineBlocks(input), out);
  assert.deepEqual(resolveRoutineBlocks(out), out);
});

test("Sunday night and Monday morning compete for the same minutes across the week boundary", () => {
  const night = blk("night", 6, 6, 1380, DAY_MIN + 90);
  const morning = blk("morning", 0, 0, 45, 120);
  const mondayWins = resolveRoutineBlocks([night, morning]);
  assert.deepEqual(spans(mondayWins), [["morning", 0, 45, 120], ["night", 6, 1380, DAY_MIN + 45]]);
  const sundayWins = placeRoutineBlock([morning], night);
  assert.deepEqual(spans(sundayWins), [["morning", 0, 90, 120], ["night", 6, 1380, DAY_MIN + 90]]);
  assert.equal(slotAt({ blocks: sundayWins }, 89)?.slot.block.id, "night");
  assert.equal(slotAt({ blocks: sundayWins }, 90)?.slot.block.id, "morning");
});

test("hourly brushes cut exact minutes without rounding or erasing adjacent half-hour blocks", () => {
  const half = blk("half", 0, 0, 510, 540);
  const base = { ...readRoutine(null), step: 60 as const, blocks: [half] };
  let serial = 0;
  const id = () => `paint-${++serial}`;
  const brush = new Set(["0,8"]);
  assert.deepEqual(paintCells(base, new Set(["0,9"]), null, id), [half]);
  const painted = paintCells(base, brush, "meals", id);
  assert.deepEqual(painted.map(b => [b.category, b.start, b.end]), [["meals", 480, 540]]);
  const longer = { ...base, blocks: [blk("long", 0, 0, 465, 615)] };
  const erased = paintCells(longer, brush, null, id);
  assert.deepEqual(spans(erased), [["long", 0, 465, 480], ["long", 0, 540, 615]]);
  assert.equal(new Set(erased.map(b => b.id)).size, 2);
});

test("erasing early Monday splits the previous Sunday's shift and keeps its original checkoff ID", () => {
  const night = blk("night", 6, 6, 1395, DAY_MIN + 135);
  const other = blk("night@1560", 4, 4, 840, 901);
  const base = { ...readRoutine(null), to: LATEST, step: 60 as const, blocks: [night, other] };
  const erase = () => paintCells(base, new Set(["0,1"]), null, () => "eraser");
  const result = erase();
  assert.deepEqual(spans(result), [
    ["night@1560", 4, 840, 901],
    ["night", 6, 1395, DAY_MIN + 60],
    ["night", 6, DAY_MIN + 120, DAY_MIN + 135],
  ]);
  assert.equal(result.find(b => b.start === night.start)?.id, night.id);
  assert.equal(new Set(result.map(b => b.id)).size, result.length);
  assert.deepEqual(erase(), result);
});

test("resolved schedules match independent minute-by-minute occupancy and are idempotent", () => {
  let seed = 904;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  };
  for (let trial = 0; trial < 12; trial++) {
    const input = Array.from({ length: 20 }, (_, i) => {
      const day = random(7), start = random(DAY_MIN);
      return blk(`b${i}`, day, Math.min(6, day + random(3)), start, Math.min(LATEST, start + 1 + random(360)));
    });
    const expected = Array<string>(WEEK_MIN).fill("");
    for (const b of input) {
      for (let d = b.day0; d <= b.day1; d++) {
        for (let m = b.start; m < b.end; m++) expected[(d * DAY_MIN + m) % WEEK_MIN] = b.label;
      }
    }
    const out = resolveRoutineBlocks(input);
    const actual = Array<string>(WEEK_MIN).fill("");
    for (const b of out) {
      assert.equal(b.day0, b.day1);
      assert.ok(b.day0 >= 0 && b.day0 < 7 && b.start >= 0 && b.start < b.end && b.end <= LATEST);
      for (let m = b.start; m < b.end; m++) {
        const minute = (b.day0 * DAY_MIN + m) % WEEK_MIN;
        assert.equal(actual[minute], "", `trial ${trial}, overlapping minute ${minute}`);
        actual[minute] = b.label;
      }
    }
    assert.equal(new Set(out.map(b => b.id)).size, out.length);
    assert.deepEqual(resolveRoutineBlocks(out), out);
    assert.deepEqual(actual, expected, `trial ${trial}`);
  }
});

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
  const base = { ...readRoutine(null), from: 450, to: 1320, blocks: [blk("w", 0, 0, 450, 450 + 4 * 30)] }; // rows 0–3 on Monday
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
    assert.equal(w.from, 0, s.id);
    assert.ok(w.to >= DAY_MIN, s.id);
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

test("a new routine covers the whole day, and an old one can be stretched to it", async () => {
  const { emptyRoutine, fullDay } = await import("../src/calendar/routineModel.ts");
  const fresh = emptyRoutine();
  assert.equal(fresh.from, 0);
  assert.equal(fresh.to, 24 * 60);
  const old = { ...fresh, from: 450, to: 1320, blocks: [blk("w", 0, 0, 480, 540)] };
  const wide = fullDay(old);
  assert.deepEqual([wide.from, wide.to], [0, 1440]);
  assert.deepEqual(wide.blocks, old.blocks);
  assert.equal(fullDay({ ...fresh, to: 26 * 60 }).to, 26 * 60);
});

test("loading every routine on the shelf shows all 24 hours without shifting saved times", async () => {
  const { readCalendar } = await import("../src/calendar/calendarModel.ts");
  const short = { id: "work", from: 450, to: 1320, step: 60, blocks: [blk("w", 0, 0, 465, 525)] };
  const night = { id: "night", from: 720, to: 1500, blocks: [blk("n", 6, 6, 1340, 1575)] };
  const doc = readCalendar({ routine: short, routineShelf: [short, night] });
  for (const r of [doc.routine!, doc.routineShelf![0]]) {
    assert.equal(r.from, 0);
    assert.equal(r.to, DAY_MIN);
    assert.equal(rows(r).length, 24);
    assert.deepEqual(r.blocks, short.blocks);
  }
  const savedNight = doc.routineShelf![1];
  assert.equal(savedNight.from, 0);
  assert.equal(savedNight.to, 1575);
  assert.deepEqual(savedNight.blocks, night.blocks);
});

test("hours and completion snapshots survive saving and editing a routine", () => {
  const log = { "2026-12-14": ["old"] };
  const completed = { "2026-12-14": [blk("old", 0, 0, 495, 540)] };
  const routine = readRoutine({ from: 480, to: 1080, blocks: [], log, completed });
  assert.deepEqual(readRoutine(JSON.parse(JSON.stringify(routine))), routine);
  assert.deepEqual(routine.log, log);
  assert.deepEqual(routine.completed, completed);
  assert.equal(readRoutine({ completed: [] }).completed, undefined);
});
