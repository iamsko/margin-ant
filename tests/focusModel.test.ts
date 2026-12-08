// The Focus timer: plans, pausing, moving between phases, Flowtime breaks and the daily log.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMinutes, advance, clockText, pause, planFor, presetById, remaining, resume, startRun, streak, todayStats,
} from "../src/focus/focusModel.ts";

const MIN = 60_000;

test("a Pomodoro plan has a long break after the fourth round", () => {
  const plan = planFor({ focus: 25, rest: 5, longRest: 20, longEvery: 4, rounds: 5 });
  assert.deepEqual(plan.map(p => `${p.kind}${p.minutes}`),
    ["focus25", "break5", "focus25", "break5", "focus25", "break5", "focus25", "long20", "focus25"]);
});

test("pausing stops the clock and resuming carries on", () => {
  let r = startRun("pomodoro", planFor(presetById("pomodoro")), "Write", 0);
  r = pause(r, 10 * MIN);
  assert.equal(remaining(r, 30 * MIN), 15 * MIN);
  r = resume(r, 30 * MIN);
  assert.equal(remaining(r, 35 * MIN), 10 * MIN);
  assert.equal(remaining(addMinutes(r, 5), 35 * MIN), 15 * MIN);
});

test("breaks start by themselves; the next focus waits for you", () => {
  let r = startRun("pomodoro", planFor(presetById("pomodoro")), "", 0);
  r = advance(r, 25 * MIN)!;
  assert.equal(r.phases[r.index].kind, "break");
  assert.equal(r.since, 25 * MIN);
  r = advance(r, 30 * MIN)!;
  assert.equal(r.phases[r.index].kind, "focus");
  assert.equal(r.since, null);
});

test("the plan ends after the last focus", () => {
  const r = startRun("x", planFor({ focus: 10, rest: 2, rounds: 1 }), "", 0);
  assert.equal(advance(r, 10 * MIN), null);
});

test("Flowtime counts up and earns a break of a fifth of the time worked", () => {
  let r = startRun("flow", planFor(presetById("flow")), "", 0);
  assert.equal(remaining(r, 50 * MIN), -50 * MIN);
  r = advance(r, 50 * MIN)!;
  assert.deepEqual(r.phases[r.index], { kind: "break", minutes: 10 });
  r = advance(r, 60 * MIN)!;
  assert.deepEqual(r.phases[r.index], { kind: "focus", minutes: 0 });
});

test("today's focus time and the streak of focus days", () => {
  const day = (offset: number) => { const d = new Date(2026, 10, 30 + offset, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const now = new Date(2026, 10, 30, 18).getTime();
  const log = [-2, -1, 0, 0].map(o => ({ day: day(o), minutes: 25, intention: "", presetId: "pomodoro", endedAt: 0 }));
  assert.deepEqual(todayStats(log, now), { minutes: 50, sessions: 2 });
  assert.equal(streak(log, now), 3);
  assert.equal(streak(log.slice(0, 2), now), 2, "a streak still counts until today ends");
});

test("clock text", () => {
  assert.equal(clockText(25 * MIN), "25:00");
  assert.equal(clockText(-(65 * MIN + 9000)), "1:05:09");
});
