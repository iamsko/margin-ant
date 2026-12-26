import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MIN,
  WEEK_MIN,
  emptyRoutine,
  explodeDays,
  readRoutine,
  type RoutineBlock,
} from "../src/calendar/routineModel.ts";
import {
  isBlockDone,
  periodDates,
  routineReport,
  setBlockDone,
  shiftPeriod,
  weeklyCategoryMinutes,
} from "../src/calendar/routineAnalytics.ts";

const mon = "2026-12-14",
  tue = "2026-12-15",
  wed = "2026-12-16",
  sun = "2026-12-20";
const work: RoutineBlock = {
  id: "w",
  day0: 0,
  day1: 0,
  start: 480,
  end: 600,
  category: "work",
  label: "Work",
};
const lunch: RoutineBlock = { ...work, id: "l", start: 570, end: 630, category: "meals", label: "Lunch" };
const routine = (...blocks: RoutineBlock[]) => ({ ...emptyRoutine(), blocks });

test("date navigation respects local weeks, leap years, daylight saving and year boundaries", () => {
  assert.deepEqual(periodDates("2027-01-01", "week"), [
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
  assert.equal(shiftPeriod("2024-01-31", "month", 1), "2024-02-29");
  assert.equal(shiftPeriod("2026-01-01", "day", -1), "2025-12-31");
  assert.equal(shiftPeriod("2026-03-06", "week", 1), "2026-03-13");
  assert.equal(periodDates("2024-02-16", "month").length, 29);
  const r = routine({ ...work, day1: 6 });
  const march = routineReport(r, "2026-03-08", "month", sun);
  assert.equal(march.available, DAY_MIN * 31);
  assert.equal(march.planned, 31 * 120);
  assert.equal(march.unallocated + march.planned, march.available);
});

test("the top block takes overlap once, and checking a block counts its scheduled length", () => {
  let r = routine(work, lunch);
  const original = structuredClone(r);
  const planned = routineReport(r, mon, "week", mon);
  assert.equal(planned.planned, 150);
  assert.equal(planned.overlap, 30);
  assert.equal(planned.unallocated, WEEK_MIN - 150);
  assert.equal(weeklyCategoryMinutes(r).work, 90);
  assert.equal(weeklyCategoryMinutes(r).meals, 60);
  assert.deepEqual(r, original);
  r = setBlockDone(r, mon, work, true, mon);
  const partial = routineReport(r, mon, "day", mon);
  assert.equal(partial.checked, 120);
  assert.equal(partial.completed, 1);
  assert.equal(partial.due, 2);
  r = setBlockDone(r, mon, lunch, true, mon);
  const full = routineReport(r, mon, "day", mon);
  assert.equal(full.checked, 150);
  assert.equal(
    full.categories.reduce((t, c) => t + c.checked, 0),
    150,
  );
  assert.equal(
    full.activities.reduce((t, c) => t + c.planned, 0),
    150,
  );
  assert.equal(full.completed, 2);
});

test("overnight blocks are split across calendar months but counted once for completion", () => {
  const night = { ...work, day0: 6, day1: 6, start: 1380, end: 1560 };
  const done = setBlockDone(routine(night), "2026-05-31", night, true, sun);
  const may = routineReport(done, "2026-05-31", "month", sun);
  const june = routineReport(done, "2026-06-01", "month", sun);
  assert.equal(may.checked, 60);
  assert.equal(june.checked, 120);
  assert.equal(june.days[0].entries[0].day, "2026-05-31");
  assert.equal(june.days[0].entries[0].done, true);
  const midweek = { ...night, day0: 0, day1: 0 };
  const week = routineReport(setBlockDone(routine(midweek), mon, midweek, true, tue), mon, "week", tue);
  assert.equal(week.completed, 1);
  assert.equal(week.due, 1);
  assert.equal(week.checked, 180);
  assert.deepEqual(
    week.periods.map((t) => t.checked),
    [120, 0, 0, 60],
  );
});

test("log snapshots survive changes and deletion, and can still be unchecked", () => {
  const r = routine(work);
  r.targets.work = 600;
  const checked = setBlockDone(r, mon, work, true, tue);
  assert.equal(isBlockDone(checked, mon, work), true);
  assert.equal(setBlockDone(checked, mon, work, true, tue), checked);
  const changed = readRoutine(
    JSON.parse(
      JSON.stringify({
        ...checked,
        blocks: [{ ...work, label: "New name", end: 720 }],
      }),
    ),
  );
  const report = routineReport(changed, mon, "day", tue);
  assert.equal(report.planned, 240);
  assert.equal(report.checked, 120);
  assert.equal(report.days[0].entries[0].block.label, "Work");
  const removed = { ...changed, blocks: [] };
  assert.equal(routineReport(removed, mon, "day", tue).checked, 120);
  const cleared = setBlockDone(removed, mon, work, false, tue);
  assert.deepEqual(cleared.log, {});
  assert.deepEqual(cleared.completed, {});
  assert.equal(cleared.targets.work, 600);
  assert.deepEqual(r.log, {});
});

test("future blocks cannot be checked and do not lower progress through today", () => {
  const daily = { ...work, day1: 6 };
  const r = routine(daily);
  assert.equal(setBlockDone(r, tue, daily, true, mon), r);
  const late = { ...work, start: 1470, end: 1560 };
  assert.equal(setBlockDone(r, mon, late, true, mon), r);
  const report = routineReport(setBlockDone(r, mon, daily, true, mon), mon, "week", mon);
  assert.equal(report.completed, 1);
  assert.equal(report.due, 1);
  assert.equal(report.planned, 7 * 120);
  assert.equal(report.checked, 120);
});

test("legacy checkoffs follow exploded weekdays and an interrupted streak resets", () => {
  const r = routine(...explodeDays([{ ...work, day1: 6 }]));
  r.log = { [mon]: ["w"], [tue]: ["w"], "2026-12-17": ["w"] };
  assert.ok(isBlockDone(r, tue, r.blocks[1]));
  const report = routineReport(r, wed, "week", sun);
  assert.equal(report.completed, 3);
  assert.equal(report.longest, 2);
  assert.equal(report.checkedDays, 3);
  assert.equal(report.activities.length, 1);
  assert.equal(report.activities[0].checkedDays, 3);
  assert.equal(report.activities[0].days, 7);
  assert.equal(setBlockDone(r, tue, r.blocks[1], false, sun).log[tue], undefined);
});

test("empty and malformed entries leave valid totals and unknown categories remain visible", () => {
  const bad = readRoutine({
    blocks: [work, { id: "broken" }, { ...work, id: "neg", start: -30 }, { ...lunch, category: "missing" }],
    log: { [mon]: "bad" },
    completed: { [mon]: null },
  });
  const report = routineReport(bad, mon, "day", mon);
  assert.equal(report.planned, 150);
  assert.equal(report.checked, 0);
  assert.equal(report.categories.find((c) => c.id === "missing")?.planned, 60);
  const empty = routineReport(emptyRoutine(), mon, "week", mon);
  assert.equal(empty.unallocated, WEEK_MIN);
  assert.equal(empty.planned, 0);
  assert.equal(empty.longest, 0);
});
