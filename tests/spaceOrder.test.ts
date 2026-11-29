// Spaces are rearranged by holding a square and dragging it, or with Alt and the arrow keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { arrowTarget, columnsIn, moveTo, slotAt } from "../src/lib/spaceOrder.ts";

const ids = ["a", "b", "c", "d"];
// Five squares, three to a row.
const slots = [0, 1, 2, 3, 4].map((n) => ({ x: (n % 3) * 120, y: Math.floor(n / 3) * 150, width: 100, height: 130 }));

test("a square moves to its new place and the others close up", () => {
  assert.deepEqual(moveTo(ids, "a", 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTo(ids, "d", 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveTo(ids, "b", 99), ["a", "c", "d", "b"]);
  assert.deepEqual(moveTo(ids, "b", -3), ["b", "a", "c", "d"]);
  assert.equal(moveTo(ids, "b", 1), ids);
  assert.equal(moveTo(ids, "missing", 0), ids);
});

test("the pointer picks the square it is over, and nothing in the gaps", () => {
  assert.equal(slotAt({ x: 130, y: 10 }, slots), 1);
  assert.equal(slotAt({ x: 10, y: 160 }, slots), 3);
  assert.equal(slotAt({ x: 110, y: 10 }, slots), null);
  assert.equal(slotAt({ x: -20, y: 10 }, slots), null);
});

test("dragging past the last square puts it at the end", () => {
  assert.equal(slotAt({ x: 300, y: 200 }, slots), 4);
  assert.equal(slotAt({ x: 40, y: 420 }, slots), 4);
});

test("the arrow keys move by one square or one row", () => {
  assert.equal(columnsIn(slots), 3);
  assert.equal(arrowTarget(1, "ArrowLeft", 3, 5), 0);
  assert.equal(arrowTarget(1, "ArrowRight", 3, 5), 2);
  assert.equal(arrowTarget(4, "ArrowUp", 3, 5), 1);
  assert.equal(arrowTarget(0, "ArrowDown", 3, 5), 3);
  for (const [from, key] of [[0, "ArrowLeft"], [4, "ArrowRight"], [2, "ArrowUp"], [3, "ArrowDown"], [1, "Enter"]] as const) {
    assert.equal(arrowTarget(from, key, 3, 5), null, `${from} ${key}`);
  }
});
