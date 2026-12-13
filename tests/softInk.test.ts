import test from "node:test";
import assert from "node:assert/strict";
import { INK_LIFE, MAX_FRESH, MAX_TYPED, addInk, mapInk, nextPrune, pruneInk } from "../src/lib/softInk.ts";

test("addInk keeps typed ranges and skips long inserts", () => {
  const list = addInk([], [[3, 4], [10, 10 + MAX_TYPED + 1], [5, 5]], 100, 1);
  assert.deepEqual(list, [{ from: 3, to: 4, born: 100, id: 1 }]);
});

test("addInk caps how many ranges it tracks", () => {
  let list = addInk([], [[1, 2]], 0, 0);
  for (let i = 0; i < MAX_FRESH + 10; i++) list = addInk(list, [[i + 2, i + 3]], i, i + 1);
  assert.equal(list.length, MAX_FRESH);
  assert.equal(list[list.length - 1].from, MAX_FRESH + 11);
});

test("mapInk shifts ranges and drops deleted ones", () => {
  const list = [{ from: 5, to: 6, born: 0, id: 1 }, { from: 9, to: 10, born: 0, id: 2 }];
  // Insert two characters before 5.
  assert.deepEqual(mapInk(list, p => p + 2).map(f => f.from), [7, 11]);
  // Delete 4..8: the first range collapses.
  const del = (p: number) => (p <= 4 ? p : p >= 8 ? p - 4 : 4);
  assert.deepEqual(mapInk(list, del).map(f => f.id), [2]);
});

test("pruneInk and nextPrune follow the settle time", () => {
  const list = addInk([], [[1, 2]], 1000, 1);
  assert.equal(pruneInk(list, 1000 + INK_LIFE - 1), list);
  assert.deepEqual(pruneInk(list, 1000 + INK_LIFE), []);
  assert.equal(nextPrune(list, 1100), INK_LIFE - 100);
  assert.equal(nextPrune([], 0), -1);
});
