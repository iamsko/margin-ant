// A space without a cover still gets a square of its own: its first letter on a steady colour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SPACE_TONES, spaceInitial, spaceTone } from "../src/lib/spaceTile.ts";

test("the letter is the first one of the name, whole and in capitals", () => {
  assert.equal(spaceInitial("  personal advice."), "P");
  assert.equal(spaceInitial("éclair"), "É");
  assert.equal(spaceInitial("🌱 Garden"), "🌱");
  assert.equal(spaceInitial("भारत"), "भा");
  assert.equal(spaceInitial("   "), "");
});

test("a space keeps its colour, and spaces differ from one another", () => {
  assert.equal(spaceTone("0b6d3c1e-first"), spaceTone("0b6d3c1e-first"));
  const seen = new Set(Array.from({ length: 40 }, (_, n) => spaceTone(`space-${n}`)));
  assert.equal(seen.size, SPACE_TONES);
  for (const tone of seen) assert.ok(tone >= 0 && tone < SPACE_TONES);
});
