// The phone overview carries the calendar, routine and focus, and nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCalendar } from "../src/calendar/calendarModel.ts";
import { exampleBlocks } from "../src/calendar/routineModel.ts";
import { buildSnapshot } from "../src/phone/phoneSnapshot.ts";

const event = (over: Record<string, unknown>) => ({
  id: "e1", title: "Dentist", date: "2026-12-02", endDate: "2026-12-02", allDay: false, start: 600, end: 660, calendarId: "personal",
  notes: "secret notes", location: "Main St", repeat: "none", repeatUntil: null, remind: null, done: false, doneDates: [], skipDates: [],
  createdAt: "", updatedAt: "", ...over,
});

test("the overview has today's neighbourhood of the calendar, without event notes", () => {
  const doc = readCalendar({
    calendars: [{ id: "personal", name: "Personal", color: "amber" }, { id: "hidden", name: "H", color: "sky", hidden: true }],
    events: [event({}), event({ id: "e2", title: "Hidden", calendarId: "hidden" }), event({ id: "e3", title: "Far away", date: "2027-06-01", endDate: "2027-06-01" })],
    routine: { title: "Week", blocks: exampleBlocks(), log: { "2026-11-30": ["ex-1"], "2025-01-01": ["old"] } },
  });
  const snap = buildSnapshot(doc, { goalMinutes: 180, log: [{ day: "2026-12-01", minutes: 25 }, { day: "2026-12-01", minutes: 50 }] }, new Date(2026, 11, 1, 9));
  const titles = snap.days.flatMap(d => d.items.map(i => i.title));
  assert.deepEqual(titles, ["Dentist"]);
  assert.equal(snap.days[0].items[0].color, "#eaa66d");
  assert.equal(JSON.stringify(snap).includes("secret notes"), false);
  assert.ok(snap.routine && snap.routine.blocks.length > 10);
  assert.deepEqual(Object.keys(snap.routine!.log), ["2026-11-30"]);
  assert.deepEqual(snap.focus, { goal: 180, log: [{ day: "2026-12-01", minutes: 75 }] });
  assert.equal(snap.weather, null);
});

test("an empty routine and no focus history send nothing for them", () => {
  const snap = buildSnapshot(readCalendar(null), null, new Date(2026, 11, 1, 9));
  assert.equal(snap.routine, null);
  assert.equal(snap.focus, null);
  assert.deepEqual(snap.days, []);
});
