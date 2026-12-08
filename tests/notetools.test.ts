// Date choices, timers, tool and torque tokens, and procedure steps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dateChoices } from "../src/lib/dateInsert.ts";
import { describeDuration, findTokens, formatClock, parseDuration, stripTokens } from "../src/lib/timerTokens.ts";
import { parseSteps, setStepChecked } from "../src/lib/procedure.ts";

test("date choices cover the usual ways to write a date and time", () => {
  const c = Object.fromEntries(dateChoices(new Date(2026, 11, 7, 19, 5), "en-GB").map(x => [x.id, x.text]));
  assert.equal(c.full, "Monday, 7 December 2026");
  assert.equal(c.iso, "2026-12-07");
  assert.equal(c["iso-time"], "2026-12-07 19:05");
  assert.equal(c["time-24"], "19:05");
  assert.equal(c.weekday, "Monday");
  assert.equal(c["month-year"], "December 2026");
  assert.equal(c.week, "Week 50, 2026");
  assert.match(c["full-time"], /Monday, 7 December 2026, 19:05/);
});

test("durations are read in the ways people write them", () => {
  assert.equal(parseDuration("10"), 600);
  assert.equal(parseDuration("10 min"), 600);
  assert.equal(parseDuration("1h 30m"), 5400);
  assert.equal(parseDuration("90 s"), 90);
  assert.equal(parseDuration("1:30"), 90);
  assert.equal(parseDuration("2 hours"), 7200);
  assert.equal(parseDuration("soon"), null);
  assert.equal(parseDuration(""), null);
  assert.equal(formatClock(65), "1:05");
  assert.equal(formatClock(3725), "1:02:05");
  assert.equal(describeDuration(5400), "1 h 30 min");
});

test("tokens are found in text and can be stripped out", () => {
  const text = "Undo the nut {tool: 17 mm socket} to {torque: 35 Nm} then {timer 5 min} and {timer later}";
  const kinds = findTokens(text).map(t => [t.kind, t.value, t.seconds]);
  assert.deepEqual(kinds, [["tool", "17 mm socket", undefined], ["torque", "35 Nm", undefined], ["timer", "5 min", 300]]);
  assert.equal(stripTokens("Undo {tool: x} the nut {timer 5 min}"), "Undo the nut");
});

const md = [
  "# Brakes",
  "",
  "- [ ] Remove the wheel {tool: 19 mm socket} {torque: 120 Nm}",
  "    ![wheel](media/wheel.png)",
  "    Keep the nuts in order.",
  "- [x] Let it settle {timer 5 min}",
  "- [ ] Check it",
  "",
  "Not a step.",
].join("\n");

test("a checklist is read as steps with tools, torque, timers, pictures and notes", () => {
  const steps = parseSteps(md);
  assert.equal(steps.length, 3);
  assert.equal(steps[0].text, "Remove the wheel");
  assert.deepEqual(steps[0].tools, ["19 mm socket"]);
  assert.deepEqual(steps[0].torque, ["120 Nm"]);
  assert.deepEqual(steps[0].images, [{ alt: "wheel", src: "media/wheel.png" }]);
  assert.deepEqual(steps[0].notes, ["Keep the nuts in order."]);
  assert.equal(steps[1].checked, true);
  assert.deepEqual(steps[1].timers, [{ label: "5 min", seconds: 300 }]);
  assert.equal(steps[2].line, 6);
  assert.deepEqual(steps[2].notes, []);
});

test("ticking a step changes only its box", () => {
  const next = setStepChecked(md, 2, true);
  assert.equal(next.split("\n")[2].startsWith("- [x] Remove the wheel"), true);
  assert.equal(next.split("\n")[5], md.split("\n")[5]);
  assert.equal(setStepChecked(next, 2, false), md);
  assert.equal(setStepChecked(md, 0, true), md);
});
