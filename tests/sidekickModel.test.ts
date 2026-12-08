// The Sidekick workspace: opening old saves, removing and moving items with their comments, and shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { anchor, bubbleNeck, curve, moveItem, readSidekick, removeItem, type SidekickDoc } from "../src/sidekick/sidekickModel.ts";

const doc: SidekickDoc = {
  version: 2,
  items: [
    { id: "e", kind: "excerpt", x: 0, y: 0, w: 200, text: "Quote", tone: "amber" },
    { id: "c", kind: "comment", x: 260, y: 0, w: 160, text: "Why?", tone: "cyan", on: "e" },
    { id: "t", kind: "text", x: 0, y: 200, w: 160, text: "Idea", tone: "cyan" },
  ],
  links: [{ id: "l", from: "e", to: "t" }],
  ink: [],
};

test("saves from the earlier graph-based Sidekick still open", () => {
  const old = { version: 1, nodes: [{ id: "a", kind: "excerpt", x: 1, y: 2, width: 250, text: "Q", source: { noteId: "n", title: "T" } }, { id: "b", kind: "sticky", x: 0, y: 0, text: "S" }],
    edges: [{ id: "x", from: { node: "a" }, to: { node: "b" } }] };
  const read = readSidekick(old);
  assert.equal(read.version, 2);
  assert.deepEqual(read.items.map(i => [i.id, i.kind, i.w]), [["a", "excerpt", 250], ["b", "text", 220]]);
  assert.deepEqual(read.links, [{ id: "x", from: "a", to: "b" }]);
  assert.deepEqual(readSidekick(null).items, []);
});

test("removing an excerpt removes its comments and links", () => {
  const after = removeItem(doc, "e");
  assert.deepEqual(after.items.map(i => i.id), ["t"]);
  assert.equal(after.links.length, 0);
});

test("comments travel with the item they are about", () => {
  const after = moveItem(doc, "e", 10, 20);
  assert.deepEqual(after.items.filter(i => i.id !== "t").map(i => [i.x, i.y]), [[10, 20], [270, 20]]);
});

test("links leave from the side facing the other item", () => {
  const box = { x: 0, y: 0, w: 100, h: 50 };
  assert.deepEqual(anchor(box, { x: 400, y: 30 }), { x: 100, y: 25 });
  assert.deepEqual(anchor(box, { x: 50, y: 400 }), { x: 50, y: 50 });
  assert.match(curve({ x: 0, y: 0 }, { x: 100, y: 50 }), /^M0,0 C/);
  assert.match(bubbleNeck({ x: 0, y: 0, w: 100, h: 80 }, { x: 160, y: 10, w: 100, h: 60 }), /Z$/);
});
