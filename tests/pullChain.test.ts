// The lamp's pull-chain switch: the rope physics, the switch's travel, and when a pull toggles.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHAIN, beginDrag, createChain, dragTo, endDrag, fobOf, nudge, reach, snapToRest, step, travelOf,
  type ChainState,
} from "../src/lib/pullChainModel.ts";

const AX = 98;
const AY = 22;
const FRAME = 1 / 60;
const REST_LEN = (CHAIN.beads - 1) * CHAIN.pitch + CHAIN.fobLink;

function run(s: ChainState, seconds: number, each?: (t: number) => void) {
  let t = 0;
  while (t < seconds) { step(s, FRAME); t += FRAME; each?.(t); }
}

function linksOk(s: ChainState) {
  const n = CHAIN.beads;
  for (let i = 0; i < n - 1; i++) {
    const d = Math.hypot(s.px[i + 1] - s.px[i], s.py[i + 1] - s.py[i]);
    assert.ok(d <= CHAIN.pitch + 0.25, `link ${i} stretched to ${d}`);
    assert.ok(d >= CHAIN.minPitch - 0.25, `link ${i} squashed to ${d}`);
  }
  const f = Math.hypot(s.px[n] - s.px[n - 1], s.py[n] - s.py[n - 1]);
  assert.ok(Math.abs(f - CHAIN.fobLink) < 0.3, `fob link ${f}`);
}

test("a new chain hangs straight down from the switch at rest length", () => {
  const s = createChain(AX, AY);
  assert.equal(s.px.length, CHAIN.beads + 1);
  assert.equal(s.px[0], AX);
  assert.equal(s.py[0], AY);
  const fob = fobOf(s);
  assert.equal(fob.x, AX);
  assert.ok(Math.abs(fob.y - (AY + REST_LEN)) < 1e-9);
  assert.equal(travelOf(s), 0);
  assert.equal(s.asleep, true);
});

test("a hanging chain left alone stays put and the loop is told to stop", () => {
  const s = createChain(AX, AY);
  s.asleep = false;
  run(s, 1);
  assert.equal(s.asleep, true);
  assert.ok(Math.abs(fobOf(s).x - AX) < 0.05);
  assert.ok(Math.abs(fobOf(s).y - (AY + REST_LEN)) < 0.3);
});

test("pushed sideways it swings like a pendulum, then settles and sleeps", () => {
  const s = createChain(AX, AY);
  // Lift the fob off to the side and let go: a pendulum release.
  beginDrag(s, fobOf(s).x, fobOf(s).y);
  for (let i = 0; i < 20; i++) { dragTo(s, AX + 35, AY + 30); step(s, FRAME); }
  assert.equal(endDrag(s).toggle, false);
  let crossings = 0;
  let side = Math.sign(fobOf(s).x - AX);
  let sleptAt = -1;
  run(s, 12, (t) => {
    const now = Math.sign(fobOf(s).x - AX);
    if (now !== 0 && now !== side) { crossings++; side = now; }
    if (s.asleep && sleptAt < 0) sleptAt = t;
  });
  assert.ok(crossings >= 4, `swung back and forth (${crossings} crossings)`);
  assert.ok(sleptAt > 1 && sleptAt < 10, `went to sleep at ${sleptAt}s`);
  assert.ok(Math.abs(fobOf(s).x - AX) < 1, "came to rest hanging down");
  linksOk(s);
});

test("the swing period feels like a real hand-sized chain (0.6-1.3 s)", () => {
  const s = createChain(AX, AY);
  nudge(s, 120);
  const xs: number[] = [];
  let t = 0;
  const times: number[] = [];
  let prev = fobOf(s).x - AX;
  while (t < 4) {
    step(s, 1 / 240); t += 1 / 240;
    const x = fobOf(s).x - AX;
    if (prev < 0 && x >= 0) times.push(t);
    prev = x; xs.push(x);
  }
  assert.ok(times.length >= 2, "crossed upward at least twice");
  const period = times[1] - times[0];
  assert.ok(period > 0.6 && period < 1.3, `period ${period}`);
});

test("reach: inside the rope's length nothing is clamped and the switch is not pulled", () => {
  const r = reach(AX, AY, AX + 10, AY + 40);
  assert.deepEqual(r, { x: AX + 10, y: AY + 40, travel: 0 });
});

test("reach: pulling straight down draws the chain out of the switch, up to its travel", () => {
  const r = reach(AX, AY, AX, AY + REST_LEN + 8);
  assert.ok(Math.abs(r.travel - 8) < 1e-9);
  assert.equal(r.y, AY + REST_LEN + 8);
  const far = reach(AX, AY, AX, AY + REST_LEN + 60);
  assert.equal(far.travel, CHAIN.travelMax);
  assert.ok(Math.abs(far.y - (AY + REST_LEN + CHAIN.travelMax)) < 1e-9);
});

test("reach: a sideways tug at the switch's level never pulls the switch", () => {
  const r = reach(AX, AY, AX + 200, AY);
  assert.equal(r.travel, 0);
  assert.ok(Math.abs(Math.hypot(r.x - AX, r.y - AY) - REST_LEN) < 1e-9);
});

test("a pull past the engage point latches, and release toggles exactly once", () => {
  const s = createChain(AX, AY);
  const start = fobOf(s);
  beginDrag(s, start.x, start.y);
  let engagedEvents = 0;
  for (let i = 0; i < 30; i++) {
    dragTo(s, start.x, start.y + 25);
    if (step(s, FRAME).engagedNow) engagedEvents++;
  }
  assert.equal(engagedEvents, 1);
  assert.equal(travelOf(s), CHAIN.travelMax);
  assert.equal(s.engaged, true);
  // Easing back up before letting go does not cancel: the switch has already clicked over.
  for (let i = 0; i < 5; i++) { dragTo(s, start.x, start.y + 2); step(s, FRAME); }
  assert.equal(endDrag(s).toggle, true);
  assert.equal(s.engaged, false);
  assert.equal(endDrag(s).toggle, false, "a second release does nothing");
});

test("after an engaged release the switch spring snaps the chain back up fast", () => {
  const s = createChain(AX, AY);
  const start = fobOf(s);
  beginDrag(s, start.x, start.y);
  for (let i = 0; i < 20; i++) { dragTo(s, start.x, start.y + 30); step(s, FRAME); }
  endDrag(s);
  let t = 0;
  while (travelOf(s) > 0 && t < 1) { step(s, 1 / 240); t += 1 / 240; }
  assert.ok(t < 0.1, `travel back to 0 in ${t}s`);
  // The yank throws the fob upward before gravity brings it back: a bounce.
  let minY = Infinity;
  run(s, 0.4, () => { minY = Math.min(minY, fobOf(s).y); });
  assert.ok(minY < AY + REST_LEN - 3, `fob bounced up to ${minY}`);
  run(s, 10);
  assert.equal(s.asleep, true);
  linksOk(s);
});

test("a short pull below the engage point is just a swing, no toggle", () => {
  const s = createChain(AX, AY);
  const start = fobOf(s);
  beginDrag(s, start.x, start.y);
  for (let i = 0; i < 20; i++) {
    dragTo(s, start.x, start.y + CHAIN.engageAt - 4);
    assert.equal(step(s, FRAME).engagedNow, false);
  }
  assert.ok(travelOf(s) < CHAIN.engageAt);
  assert.equal(endDrag(s).toggle, false);
});

test("a fast flick down in a single frame still engages and toggles", () => {
  const s = createChain(AX, AY);
  const start = fobOf(s);
  beginDrag(s, start.x, start.y);
  dragTo(s, start.x + 6, start.y + 40);
  const r = step(s, FRAME);
  assert.equal(r.engagedNow, true);
  assert.equal(endDrag(s).toggle, true);
  run(s, 0.5);
  linksOk(s);
});

test("the grab point keeps its offset from the fob, so the fob does not jump", () => {
  const s = createChain(AX, AY);
  const f = fobOf(s);
  beginDrag(s, f.x + 5, f.y - 3);
  dragTo(s, f.x + 5, f.y - 3);
  step(s, FRAME);
  assert.ok(Math.abs(fobOf(s).x - f.x) < 0.01);
  assert.ok(Math.abs(fobOf(s).y - f.y) < 0.01);
});

test("violent dragging keeps every link in range and nothing above the ceiling", () => {
  const s = createChain(AX, AY);
  const f = fobOf(s);
  beginDrag(s, f.x, f.y);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 200; i++) {
    dragTo(s, AX + (rnd() - 0.5) * 300, AY + (rnd() - 0.3) * 200);
    step(s, FRAME);
  }
  endDrag(s);
  run(s, 2, () => {
    for (let i = 1; i < s.px.length; i++) {
      assert.ok(s.py[i] >= CHAIN.beadR - 0.01, `node ${i} through the ceiling at ${s.py[i]}`);
      assert.ok(Number.isFinite(s.px[i]) && Number.isFinite(s.py[i]));
    }
  });
  linksOk(s);
});

test("a hover nudge sways the chain faintly and it goes back to sleep", () => {
  const s = createChain(AX, AY);
  nudge(s, 30);
  assert.equal(s.asleep, false);
  let maxDx = 0;
  run(s, 8, () => { maxDx = Math.max(maxDx, Math.abs(fobOf(s).x - AX)); });
  assert.ok(maxDx > 0.5 && maxDx < 10, `faint sway of ${maxDx}px`);
  assert.equal(s.asleep, true);
});

test("snapToRest puts the chain straight and still (reduced motion)", () => {
  const s = createChain(AX, AY);
  nudge(s, 200);
  run(s, 0.2);
  snapToRest(s);
  const fresh = createChain(AX, AY);
  assert.deepEqual(Array.from(s.px), Array.from(fresh.px));
  assert.deepEqual(Array.from(s.py), Array.from(fresh.py));
  assert.equal(travelOf(s), 0);
  assert.equal(s.asleep, true);
});
