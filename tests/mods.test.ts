// The Skill Tree room: ordering and trees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addOutline, branch, colorIndex, countFocus, emptySkill, levelOf, link, openSpot, readSkills, removeStep, setDone, stepState, stepsFromOutline, tidy, type Skill } from "../src/mods/skillsModel.ts";

import { CENTRE, HEAD, bough, follow, girth, slide, snap, wrapTitle } from "../src/mods/skillGeometry.ts";

const ids = () => { let n = 0; return () => `n${++n}`; };
/** No two steps sit on top of each other. */
const apart = (s: Skill) => s.steps.every((a, i) => s.steps.every((b, j) => i === j || Math.abs(a.x - b.x) >= 190 || Math.abs(a.y - b.y) >= 56));

test("skill tree: anything can be checked off in any order", () => {
  const steps = stepsFromOutline("Chords\n  G major\n    Songs\n  Rhythm\n- Reading", null, ids());
  assert.deepEqual(steps.map(s => [s.title, s.parent]), [["Chords", null], ["G major", "n1"], ["Songs", "n2"], ["Rhythm", "n1"], ["Reading", null]]);
  let s: Skill = { ...emptySkill("s", "Guitar"), steps };
  assert.deepEqual(s.steps.map(x => stepState(s, x)), ["ready", "far", "far", "far", "ready"]);
  s = setDone(s, "n3", true);
  assert.deepEqual(s.steps.map(x => x.done), [false, false, true, false, false]);
  assert.equal(setDone(s, "n3", false).steps[2].done, false);
  assert.equal(removeStep(s, "n2").steps.find(x => x.id === "n3")!.parent, "n1");
  assert.deepEqual([...branch(s, "n1")].sort(), ["n1", "n2", "n3", "n4"]);
  assert.deepEqual(["n1", "n3", "n5"].map(id => colorIndex(s, s.steps.find(x => x.id === id)!)), [0, 0, 0]);
  const copper = { ...s, steps: s.steps.map(x => x.id === "n1" ? { ...x, color: 2 } : x) };
  assert.deepEqual(["n1", "n3", "n5"].map(id => colorIndex(copper, copper.steps.find(x => x.id === id)!)), [2, 2, 0]);
});

test("skill tree: steps get their own space, and older trees are laid out once", () => {
  const big = addOutline(emptySkill("s", "Guitar"), Array.from({ length: 6 }, (_, i) => `A${i}\n  B${i}\n    C${i}\n  D${i}`).join("\n"), null, ids());
  assert.equal(big.steps.length, 24);
  assert.ok(apart(big));
  const more = addOutline(big, "E\nF\nG", "n1", ids());
  assert.ok(apart(more));
  const spot = openSpot(big, big.steps[2]);
  assert.ok(big.steps.every(x => Math.abs(x.x - spot.x) >= 190 || Math.abs(x.y - spot.y) >= 56));
  const old = readSkills({ skills: [{ id: "s", name: "Old", steps: [{ id: "a", title: "A", parent: null, done: true }, { id: "b", title: "B", parent: "gone" }] }] }).skills[0];
  assert.ok(apart(old) && old.steps[0].done && old.steps[1].parent === null);
  assert.deepEqual(readSkills({ skills: [old] }).skills[0], old);
  const loop = { ...old, steps: [{ ...old.steps[0], id: "x", parent: "y" }, { ...old.steps[0], id: "y", parent: "x" }] };
  assert.equal(tidy(loop).steps.length, 2);
  assert.equal(colorIndex(loop, loop.steps[0]), 0);
});

test("skill tree: extra lines and levels", () => {
  let s = addOutline(emptySkill("s", "Guitar"), "A\n  B\nC", null, ids());
  assert.equal(link(s, "n1", "n2"), s);
  s = link(s, "n2", "n3");
  assert.deepEqual(s.links, [["n2", "n3"]]);
  assert.equal(link(s, "n3", "n2").links.length, 0);
  assert.equal(removeStep(s, "n3").links.length, 0);
  assert.deepEqual([levelOf(s).level, levelOf(setDone(setDone(s, "n1", true), "n2", true)).level], [1, 2]);
});

test("skill tree: Focus sessions that name the skill count once", () => {
  const s: Skill = { ...emptySkill("s", "Guitar"), ignored: [9] };
  const log = [{ day: "2026-12-01", minutes: 25, intention: "guitar: scales", endedAt: 5 }, { day: "2026-12-01", minutes: 25, intention: "guitarist essay", endedAt: 6 }, { day: "2026-12-01", minutes: 25, intention: "Guitar", endedAt: 9 }];
  const once = countFocus(s, log, ids());
  assert.deepEqual(once.practice.map(p => p.focusAt), [5]);
  assert.equal(countFocus(once, log, ids()), once);
});

test("skill tree: places, branches and following along", () => {
  assert.deepEqual(snap({ x: 403, y: -18 }), { x: 400, y: -20 });
  // Dragging over the centre slides round it without jumping across, and dropping there lands clear of it.
  const off = (p: { x: number; y: number }) => Math.abs(p.x) >= CENTRE.w / 2 + HEAD.w / 2 || Math.abs(p.y) >= CENTRE.h / 2 + HEAD.h / 2;
  for (let x = -300; x <= 300; x += 7) for (let y = -140; y <= 140; y += 7) assert.ok(off(slide({ x, y })) && off(snap({ x, y })), `${x},${y}`);
  assert.deepEqual(slide({ x: 500, y: 3 }), { x: 500, y: 3 });
  assert.ok(snap({ x: -200, y: 4 }).x < 0);
  assert.deepEqual(follow({ x: 300, y: 0 }, { x: -300, y: 40 }, { x: 564, y: 74 }), { x: -564, y: 114 });
  const b = bough({ x: 300, y: 0 }, 200, { x: 560, y: 74 }, 180), last = b[b.length - 1];
  assert.deepEqual([b[0], last], [{ x: 392, y: 0 }, { x: 478, y: 74 }]);
  assert.ok(b.every((p, i) => !i || p.x >= b[i - 1].x));
  assert.ok(bough(null, 252, { x: -320, y: 100 }, 208)[0].x < 0);
  assert.ok(girth(1) < girth(6) && girth(500) <= 7.5);
  assert.deepEqual(wrapTitle("Chord changes by ear", 13, 2), ["Chord changes", "by ear"]);
  assert.equal(wrapTitle("An extremely long name for a step", 20, 1)[0].length, 21);
});
