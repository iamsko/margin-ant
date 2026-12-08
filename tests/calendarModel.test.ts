// The calendar's date arithmetic, repeats, overlaps and quick-add sentences.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, addMonths, isoWeek, layoutDay, monthGrid, occurrencesBetween, parseQuickAdd, readCalendar, startsOn,
  type CalEvent,
} from "../src/calendar/calendarModel.ts";

const event = (over: Partial<CalEvent>): CalEvent => ({
  id: "e", title: "Event", date: "2026-11-02", endDate: "2026-11-02", allDay: false, start: 540, end: 600,
  calendarId: "personal", notes: "", location: "", repeat: "none", repeatUntil: null, remind: null,
  done: false, doneDates: [], skipDates: [], createdAt: "", updatedAt: "", ...over,
});

test("dates step across months, years and daylight-saving changes", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-29", 1), "2026-03-30");
  assert.equal(addDays("2026-11-01", -1), "2026-10-31");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(isoWeek("2026-11-30"), 49);
});

test("the month grid is six weeks and starts on the chosen weekday", () => {
  const monday = monthGrid(2026, 10, 1);
  assert.equal(monday.length, 42);
  assert.equal(monday[0], "2026-10-26");
  assert.equal(monthGrid(2026, 10, 0)[0], "2026-11-01");
});

test("repeating events land on the right days", () => {
  const weekly = event({ repeat: "weekly" });
  assert.ok(startsOn(weekly, "2026-11-16"));
  assert.ok(!startsOn(weekly, "2026-11-17"));
  const weekdays = event({ repeat: "weekdays" });
  assert.ok(!startsOn(weekdays, "2026-11-07"));
  const monthly = event({ repeat: "monthly", date: "2026-01-31", endDate: "2026-01-31" });
  assert.ok(startsOn(monthly, "2026-02-28"), "the 31st falls on the last day of a short month");
  assert.ok(!startsOn(monthly, "2026-03-28"));
  const until = event({ repeat: "daily", repeatUntil: "2026-11-04", skipDates: ["2026-11-03"] });
  assert.deepEqual(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"].map(d => startsOn(until, d)), [true, false, true, false]);
});

test("multi-day events show on every day they cover, even from before the range", () => {
  const trip = event({ allDay: true, start: null, end: null, date: "2026-10-30", endDate: "2026-11-02" });
  const days = occurrencesBetween([trip], "2026-11-01", "2026-11-03");
  assert.equal(days.get("2026-11-01")!.length, 1);
  assert.equal(days.get("2026-11-02")![0].last, true);
  assert.equal(days.get("2026-11-03")!.length, 0);
});

test("done is remembered per occurrence for repeating events", () => {
  const habit = event({ repeat: "daily", doneDates: ["2026-11-03"] });
  const days = occurrencesBetween([habit], "2026-11-02", "2026-11-03");
  assert.equal(days.get("2026-11-02")![0].done, false);
  assert.equal(days.get("2026-11-03")![0].done, true);
});

test("overlapping events sit side by side", () => {
  const days = occurrencesBetween([
    event({ id: "a", start: 540, end: 660 }), event({ id: "b", start: 600, end: 690 }), event({ id: "c", start: 720, end: 780 }),
  ], "2026-11-02", "2026-11-02");
  const placed = layoutDay(days.get("2026-11-02")!);
  const of = (id: string) => placed.find(p => p.occ.event.id === id)!;
  assert.deepEqual([of("a").column, of("b").column, of("a").columns], [0, 1, 2]);
  assert.equal(of("c").columns, 1);
});

test("quick add reads days, times and repeats out of a sentence", () => {
  const today = "2026-11-30"; // a Monday
  assert.deepEqual(parseQuickAdd("Lunch with Mia tomorrow 1pm", today),
    { title: "Lunch with Mia", date: "2026-12-01", endDate: "2026-12-01", allDay: false, start: 780, end: 840, repeat: "none" });
  const gym = parseQuickAdd("Gym every wednesday 7-8am", today);
  assert.deepEqual([gym.title, gym.date, gym.start, gym.end, gym.repeat], ["Gym", "2026-12-02", 420, 480, "weekly"]);
  const trip = parseQuickAdd("Flight to Lisbon dec 12 at 9:30", today);
  assert.deepEqual([trip.title, trip.date, trip.start], ["Flight to Lisbon", "2026-12-12", 570]);
  const plain = parseQuickAdd("Call the bank fri", today);
  assert.deepEqual([plain.title, plain.date, plain.allDay], ["Call the bank", "2026-12-04", true]);
  assert.equal(parseQuickAdd("Review in 2 weeks", today).date, "2026-12-14");
  assert.equal(parseQuickAdd("Coffee at 3", today).start, 15 * 60);
});

test("an empty or old saved calendar still opens", () => {
  const doc = readCalendar({ events: [{ id: "x", title: "Old", date: "2026-01-01" }] });
  assert.equal(doc.events[0].endDate, "2026-01-01");
  assert.deepEqual(doc.events[0].doneDates, []);
  assert.equal(doc.prefs.weekStart, 1);
  assert.equal(readCalendar(null).calendars.length, 3);
});
