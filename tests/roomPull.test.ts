// Dragging the room title switches rooms only on a deliberate pull, not on a click that wobbles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { roomStep } from "../src/lib/roomPull.ts";

test("a small drag does nothing", () => {
  for (const distance of [0, 10, -28, 60, -89]) assert.equal(roomStep(distance), 0, String(distance));
});

test("a long pull left goes forward and a long pull right goes back", () => {
  assert.equal(roomStep(-90), 1);
  assert.equal(roomStep(140), -1);
});
