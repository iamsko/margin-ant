// The menus above a note stay inside the window.
import { test } from "node:test";
import assert from "node:assert/strict";
import { placeMenu } from "../src/lib/placeMenu.ts";

const window = { width: 1000, height: 700 };
test("a menu opens under its button and grows out of it", () => {
  const m = placeMenu({ left: 100, top: 50, bottom: 82, width: 80 }, { width: 220, height: 300 }, window);
  assert.deepEqual([m.left, m.top, m.origin], [100, 88, 40]);
});
test("a menu near the right edge is pulled in, and still grows out of its button", () => {
  const m = placeMenu({ left: 920, top: 50, bottom: 82, width: 60 }, { width: 220, height: 300 }, window);
  assert.equal(m.left, 772);
  assert.equal(m.left + m.origin, 950);
});
test("a tall menu scrolls instead of leaving the window", () => {
  const m = placeMenu({ left: 0, top: 50, bottom: 82, width: 60 }, { width: 220, height: 2000 }, window);
  assert.equal(m.top + m.maxHeight, 692);
});
test("with no room below, it opens over the button", () => {
  const m = placeMenu({ left: 0, top: 640, bottom: 672, width: 60 }, { width: 220, height: 300 }, window);
  assert.equal(m.top, 392);
});
