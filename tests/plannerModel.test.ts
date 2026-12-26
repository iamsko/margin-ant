import test from "node:test";
import assert from "node:assert/strict";
import { formatRange, layoutDay, occurrencesBetween, readCalendar, type CalEvent } from "../src/calendar/calendarModel.ts";
import { dragTimes, inAllDayRow, monthCapacity, shiftTimes, visibleMonth } from "../src/calendar/plannerModel.ts";

test("month grids keep exactly the weeks containing dates for each start day", () => {
  assert.equal(visibleMonth("2021-02-01", 1).length, 28);
  assert.equal(visibleMonth("2021-02-01", 0).length, 35);
  assert.equal(visibleMonth("2026-11-10", 1).length, 42);
  assert.equal(visibleMonth("2026-12-12", 1)[0], "2026-11-30");
});

test("the overflow count fits alongside complete cards", () => {
  assert.deepEqual(monthCapacity(5, 74, false), { shown: 2, more: 3 });
  assert.deepEqual(monthCapacity(3, 74, true), { shown: 3, more: 0 });
  assert.deepEqual(monthCapacity(3, 25, false), { shown: 0, more: 3 });
});

test("selection, moving and resizing stay in the chosen date", () => {
  assert.deepEqual(dragTimes(1439), { start: 1425, end: 1440 });
  assert.deepEqual(dragTimes(901, 798), { start: 795, end: 900 });
  assert.deepEqual(shiftTimes(480, 570, -900, false), { start: 0, end: 90 });
  assert.deepEqual(shiftTimes(634, 668, 910, false), { start: 1406, end: 1440 });
  assert.deepEqual(shiftTimes(540, 560, -30, true), { start: 540, end: 555 });
});

test("back to back fifteen minute entries get full width, including midnight", () => {
  const date = "2026-12-02";
  const events = [1410,1425].map(start => ({ id: String(start), date, endDate: date, title: "Call", start, end: start + 15, allDay: false }));
  const list = occurrencesBetween(readCalendar({ events }).events, date, date).get(date)!;
  assert.deepEqual(layoutDay(list).map(x => [x.top, x.bottom, x.columns]), [[1410, 1425, 1], [1425, 1440, 1]]);
});

test("a reminder has one due date, no artificial hour or automatic repeat, and a saved colour", () => {
  const date = "2026-12-20";
  const task = { id: "t", date, title: "Return keys", kind: "reminder", color: "sky", start: 845, end: null, allDay: false, done: true };
  const doc = readCalendar(JSON.parse(JSON.stringify(readCalendar({ events: [task] }))));
  const days = occurrencesBetween(doc.events, date, "2026-12-21");
  const o = days.get(date)![0];
  assert.equal(o.done, true);
  assert.equal(o.event.color, "sky");
  assert.equal(o.event.repeat, "none");
  assert.equal(days.get("2026-12-21")!.length, 0);
  assert.equal(inAllDayRow(o), true);
  assert.deepEqual(layoutDay([o]), []);
  assert.equal(formatRange(o.event, true), "14:05");
  assert.equal(formatRange({ ...o.event, start: null, allDay: true } as CalEvent, false), "Any time");
});

test("a legacy calendar keeps its events and starts with an empty board", () => {
  const doc = readCalendar({ events: [{ id: "old", date: "2026-11-02", title: "Meet", color: "unknown" }] });
  assert.equal(doc.events[0].title, "Meet");
  assert.equal(doc.events[0].kind, undefined);
  assert.equal(doc.events[0].color, undefined);
  assert.equal(doc.agenda.boards.length, 1);
  assert.ok(doc.agenda.boards[0].columns.every(c => !c.items.length));
});
