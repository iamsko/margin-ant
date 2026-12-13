// How spaces become the squares on the page: some alone, some stacked, in a size the person chose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dropZone, flatOrder, gridItems, nextColumns } from "../src/lib/spaceGroups.ts";

const space = (id: string, stack_id: string | null = null) => ({ id, name: id.toUpperCase(), stack_id });
const spaces = [space("a"), space("b", "s1"), space("c"), space("d", "s1"), space("e", "gone")];

test("stacked spaces share one square, placed where the first of them is", () => {
  const items = gridItems(spaces, [{ id: "s1", name: "Trips" }]);
  assert.deepEqual(items.map((i) => i.key), ["a", "stack:s1", "c", "e"]);
  const stack = items[1];
  assert.equal(stack.kind, "stack");
  assert.equal(stack.kind === "stack" && stack.stack.name, "Trips");
  assert.deepEqual(stack.kind === "stack" && stack.spaces.map((s) => s.id), ["b", "d"]);
  // A stack of one is just that space.
  assert.equal(items[3].kind, "space");
});

test("a group made on its own stays on the page with one space or none, empty ones first", () => {
  const known = [{ id: "s1", name: "Trips" }, { id: "s2", name: "Work" }, { id: "s3", name: "Later" }];
  const items = gridItems([space("a"), space("b", "s1"), space("c", "s2"), space("d", "s2")], known);
  assert.deepEqual(items.map((i) => i.key), ["stack:s3", "a", "stack:s1", "stack:s2"]);
  const [empty, , one] = items;
  assert.deepEqual(empty.kind === "stack" && empty.spaces, []);
  assert.deepEqual(one.kind === "stack" && one.spaces.map((s) => s.id), ["b"]);
  // An empty group takes no space in the saved order.
  assert.deepEqual(flatOrder(["stack:s3", "a", "stack:s1", "stack:s2"], items), ["a", "b", "c", "d"]);
});

test("a stack whose name has not arrived yet is still shown", () => {
  const [stack] = gridItems([space("b", "s1"), space("d", "s1")], []);
  assert.equal(stack.kind === "stack" && stack.stack.name, "Stack");
});

test("moving squares gives the order to save, keeping a stack's spaces together", () => {
  const items = gridItems(spaces, []);
  assert.deepEqual(flatOrder(["c", "stack:s1", "e", "a"], items), ["c", "b", "d", "e", "a"]);
});

test("the middle of a square means onto it, its sides mean before or after", () => {
  const square = { x: 100, y: 100, width: 300, height: 320 };
  assert.equal(dropZone({ x: 120, y: 200 }, square), "before");
  assert.equal(dropZone({ x: 250, y: 200 }, square), "onto");
  assert.equal(dropZone({ x: 390, y: 200 }, square), "after");
  assert.equal(dropZone({ x: 99, y: 200 }, square), null);
  assert.equal(dropZone({ x: 250, y: 421 }, square), null);
});

test("zooming changes how many squares fit a row, within sensible limits", () => {
  assert.equal(nextColumns(4, true, 1140), 3);
  assert.equal(nextColumns(4, false, 1140), 5);
  assert.equal(nextColumns(2, true, 1140), 2);
  assert.equal(nextColumns(6, false, 1140), 6);
  assert.equal(nextColumns(8, false, 4000), 8);
  assert.equal(nextColumns(3, false, 300), 2);
});
