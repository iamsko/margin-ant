import { test } from "node:test";
import assert from "node:assert/strict";
import { newBoard, saveBoard } from "../src/calendar/agendaModel.ts";
import { mergeCalendar } from "../src/calendar/calendarMerge.ts";
import { readCalendar } from "../src/calendar/calendarModel.ts";

const event = (id: string, calendarId = "personal") => ({ id, title: id, calendarId, date: "2026-12-14" });
const initial = () => readCalendar({ events: [event("a"), event("b")] });

test("agenda, routine and event writes from independent windows survive either save order", () => {
  const base = initial();
  const local = {
    ...base,
    agenda: saveBoard(base.agenda, newBoard("Reading")),
    routine: { ...base.routine!, title: "Holiday week" },
    prefs: { ...base.prefs, hour24: true },
  };
  const other = readCalendar({ ...base, events: [event("b"), event("c")], prefs: { weekNumbers: true } });
  for (const merged of [mergeCalendar(base, local, other), mergeCalendar(base, other, local)]) {
    assert.deepEqual(merged.events, other.events);
    assert.deepEqual(merged.agenda, local.agenda);
    assert.deepEqual(merged.routine, local.routine);
    assert.ok(merged.prefs.hour24 && merged.prefs.weekNumbers);
  }
});

test("independent event edits and deletions do not undo a concurrent addition", () => {
  const base = initial();
  const local = { ...base, events: [{ ...base.events[1], title: "Edited" }] };
  const other = readCalendar({ ...base, events: [event("a"), event("b"), event("c")] });
  for (const merged of [mergeCalendar(base, local, other), mergeCalendar(base, other, local)]) {
    assert.deepEqual(merged.events.map(e => e.title), ["Edited", "c"]);
  }
  assert.deepEqual(base.events.map(e => e.title), ["a", "b"]);
});

test("a new event targeting a concurrently deleted calendar moves to the first remaining calendar", () => {
  const base = initial();
  const local = { ...base, calendars: base.calendars.filter(c => c.id !== "work") };
  const other = readCalendar({ ...base, events: [...base.events, event("c", "work")] });
  assert.equal(mergeCalendar(base, local, other).events[2].calendarId, "personal");
});

test("rebase edits made during a save without dropping a new board from another window", () => {
  const base = initial();
  const left = newBoard("Personal");
  const right = newBoard("Projects");
  const next = { ...base, agenda: saveBoard(base.agenda, left) };
  const other = { ...base, agenda: saveBoard(base.agenda, right) };
  const committed = mergeCalendar(base, next, other);
  const current = { ...next, agenda: saveBoard(next.agenda, { ...left, name: "Home" }) };
  const rebased = mergeCalendar(next, current, committed);
  assert.deepEqual(rebased.agenda.boards.map(b => b.name), ["My board", "Projects", "Home"]);
  assert.equal(rebased.agenda.activeId, left.id);
  assert.equal(current.agenda.boards.length, 2);
});

test("switching a routine keeps the active routine and shelf consistent", () => {
  const base = initial();
  const next = { ...base, routine: { ...base.routine!, id: "summer" }, routineShelf: [base.routine!] };
  const other = { ...base, events: [] };
  const result = mergeCalendar(base, next, other);
  assert.equal(result.routine?.id, "summer");
  assert.deepEqual(result.routineShelf?.map(r => r.id), ["main"]);
  assert.equal(result.events.length, 0);
});
