import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyCalendar, type CalEvent } from "../src/calendar/calendarModel.ts";
import { emptyRoutine } from "../src/calendar/routineModel.ts";
import { dueReminders, LATE_MS, readSent, reminderTime } from "../src/calendar/reminderSchedule.ts";

const date = "2026-12-31",
  next = "2027-01-01";
const local = (day: string, time: string) => new Date(day + "T" + time + ":00").getTime();
const reminder = (change: Partial<CalEvent> = {}): CalEvent => ({
  id: "r",
  title: "Collect order",
  kind: "reminder",
  date,
  endDate: date,
  allDay: false,
  start: 14 * 60,
  end: null,
  calendarId: "personal",
  notes: "",
  location: "",
  repeat: "none",
  repeatUntil: null,
  remind: 0,
  done: false,
  doneDates: [],
  skipDates: [],
  createdAt: "",
  updatedAt: "",
  ...change,
});
const due = (event: CalEvent, now: number, sent = new Set<string>()) =>
  dueReminders({ ...emptyCalendar(), events: [event] }, now, sent);

test("a timed task is due exactly at its local minute and still fires after a short sleep", () => {
  const r = reminder(),
    at = local(date, "14:00");
  assert.equal(reminderTime(r, date), at);
  assert.equal(due(r, at - 1).length, 0);
  assert.equal(due(r, at)[0].title, r.title);
  assert.equal(due(r, at + LATE_MS).length, 1);
  assert.equal(due(r, at + LATE_MS + 1).length, 0);
  assert.equal(due(reminder({ start: 0 }), local(date, "00:00")).length, 1);
});

test("date-only tasks default to 9am, disabled or invalid alerts never fire", () => {
  const r = reminder({ allDay: true, start: null }),
    at = local(date, "09:00");
  assert.equal(reminderTime(r, date), at);
  assert.equal(due(r, at - 1).length, 0);
  assert.equal(due(r, at).length, 1);
  assert.equal(due({ ...r, remind: 5 }, local(date, "08:55")).length, 1);
  for (const remind of [null, -1, NaN, Infinity, 0.25]) {
    assert.equal(reminderTime({ ...r, remind }, date), null);
    assert.equal(due({ ...r, remind }, at).length, 0);
  }
});

test("completed, skipped and expired repeat occurrences are not notified", () => {
  const at = local(date, "14:00");
  assert.equal(due(reminder({ done: true }), at).length, 0);
  const repeat = reminder({ repeat: "daily", doneDates: [date] });
  assert.equal(due(repeat, at).length, 0);
  const tomorrow = local(next, "14:00");
  assert.equal(due(repeat, tomorrow).length, 1);
  assert.equal(due({ ...repeat, skipDates: [next] }, tomorrow).length, 0);
  assert.equal(due({ ...repeat, repeatUntil: date }, tomorrow).length, 0);
});

test("catch-up reaches back across midnight and advance alerts reach forward over New Year", () => {
  const late = reminder({ start: 23 * 60 + 57 });
  assert.equal(due(late, local(next, "00:03")).length, 1);
  const early = reminder({ date: next, endDate: next, start: 4, remind: 10 });
  assert.equal(due(early, local(date, "23:53")).length, 0);
  assert.match(due(early, local(date, "23:54"))[0].body, /^Tomorrow/);
  assert.equal(due(early, local(next, "00:02")).length, 1);
  assert.equal(due({ ...early, remind: 1440 }, local(date, "00:04")).length, 1);
});

test("a pending alert stays eligible until delivered, then only a new date, time or lead re-arms it", () => {
  const r = reminder({ repeat: "daily" }),
    at = local(date, "14:00");
  const sent = new Set<string>();
  const queued = due(r, at, sent);
  assert.equal(sent.size, 0);
  assert.deepEqual(due(r, at + 30_000, sent), queued);
  sent.add(queued[0].id);
  assert.equal(due({ ...r, title: "Renamed" }, at + 60_000, sent).length, 0);
  assert.equal(due({ ...r, start: 15 * 60 }, local(date, "15:00"), sent).length, 1);
  assert.equal(due({ ...r, remind: 5 }, at, sent).length, 1);
  assert.equal(due(r, local(next, "14:00"), sent).length, 1);
});

test("old event notifications keep the location, clock preference, duration and original date", () => {
  const event = reminder({ kind: undefined, end: 900, endDate: next, location: "Library" });
  const doc = emptyCalendar();
  doc.events = [event, event];
  doc.prefs.hour24 = true;
  const alerts = dueReminders(doc, local(date, "14:00"), new Set());
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].body, "Today, 14:00 – 15:00 · Library");
  assert.equal(dueReminders(doc, local(next, "14:00"), new Set()).length, 0);
  const upgraded = readSent(JSON.stringify(["r@2026-12-31@0", "routine:a@2026-12-31@840"]), doc.events);
  assert.ok(upgraded.has(alerts[0].id));
  assert.ok(upgraded.has("routine:a@2026-12-31@840"));
  assert.equal(due(event, local(date, "14:00"), upgraded).length, 0);
  assert.equal(due({ ...event, start: 870 }, local(date, "14:30"), upgraded).length, 1);
  assert.deepEqual(readSent("{bad", doc.events), new Set());
});

test("one-day leads keep wall time across DST while shorter offsets use real minutes", () => {
  const event = reminder({ date: "2026-03-08", start: 210, remind: 1440 });
  assert.equal(reminderTime(event, event.date), local("2026-03-07", "03:30"));
  const before = local("2026-03-08", "03:30") - 60 * 60_000;
  assert.equal(due({ ...event, remind: 60 }, before).length, 1);
});

test("an overnight routine alert keeps its original identity and respects completion", () => {
  const routine = emptyRoutine();
  routine.alerts = true;
  routine.blocks = [
    { id: "night", day0: 3, day1: 3, start: 1435, end: 1500, label: "Read", category: "fun" },
  ];
  const doc = { ...emptyCalendar(), routine };
  const [first] = dueReminders(doc, local(date, "23:55"), new Set());
  assert.equal(first.title, "Read");
  assert.equal(dueReminders(doc, local(next, "00:03"), new Set([first.id])).length, 0);
  routine.log[date] = ["night"];
  assert.equal(dueReminders(doc, local(next, "00:03"), new Set()).length, 0);
});
