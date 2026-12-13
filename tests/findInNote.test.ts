import test from "node:test";
import assert from "node:assert/strict";
import {
  OBJECT_CHAR,
  blockText,
  findInBlocks,
  findInText,
  foldCase,
  matchIndexFrom,
  matchLabel,
  replaceAllInText,
  stepMatch,
} from "../src/lib/findInNote.ts";

const loose = { caseSensitive: false };
const strict = { caseSensitive: true };

test("findInText ignores case unless asked", () => {
  assert.deepEqual(findInText("Cat cat CAT", "cat", loose), [{ from: 0, to: 3 }, { from: 4, to: 7 }, { from: 8, to: 11 }]);
  assert.deepEqual(findInText("Cat cat CAT", "cat", strict), [{ from: 4, to: 7 }]);
});

test("findInText never overlaps and finds nothing for an empty query", () => {
  assert.deepEqual(findInText("aaaa", "aa", loose), [{ from: 0, to: 2 }, { from: 2, to: 4 }]);
  assert.deepEqual(findInText("abc", "", loose), []);
  assert.deepEqual(findInText("abc", "zz", loose), []);
});

test("findInText stops at the limit", () => {
  assert.equal(findInText("a".repeat(50), "a", loose, 10).length, 10);
});

test("foldCase keeps every offset where it was", () => {
  const text = "İstanbul ÉCOLE";
  assert.equal(foldCase(text).length, text.length);
  assert.deepEqual(findInText("xx İstanbul École", "école", loose), [{ from: 12, to: 17 }]);
});

test("findInBlocks maps matches to document positions per block", () => {
  const blocks = [{ text: "hello world", start: 1 }, { text: "World peace", start: 14 }];
  assert.deepEqual(findInBlocks(blocks, "world", loose), [{ from: 7, to: 12 }, { from: 14, to: 19 }]);
  // "dWorld" spans the gap between blocks and must not match.
  assert.deepEqual(findInBlocks(blocks, "dworld", loose), []);
});

test("blockText puts placeholders where inline objects sit", () => {
  const text = blockText([{ text: "ab", size: 2 }, { size: 1 }, { text: "cd", size: 2 }]);
  assert.equal(text, `ab${OBJECT_CHAR}cd`);
  assert.deepEqual(findInText(text, "bc", loose), []);
  assert.deepEqual(findInText(text, "cd", loose), [{ from: 3, to: 5 }]);
});

test("matchIndexFrom picks the next match after the cursor and wraps", () => {
  const ranges = [{ from: 2, to: 4 }, { from: 10, to: 12 }];
  assert.equal(matchIndexFrom(ranges, 0), 0);
  assert.equal(matchIndexFrom(ranges, 5), 1);
  assert.equal(matchIndexFrom(ranges, 11), 0);
  assert.equal(matchIndexFrom([], 3), -1);
});

test("stepMatch wraps both ways", () => {
  assert.equal(stepMatch(0, 3, 1), 1);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(-1, 3, -1), 2);
  assert.equal(stepMatch(0, 0, 1), -1);
});

test("matchLabel reads like a counter", () => {
  assert.equal(matchLabel(2, 12, "x"), "3 of 12");
  assert.equal(matchLabel(-1, 0, "x"), "No results");
  assert.equal(matchLabel(-1, 0, ""), "");
  assert.equal(matchLabel(0, 10, "x", 10), "1 of 10+");
});

test("replaceAllInText swaps every match", () => {
  assert.deepEqual(replaceAllInText("Cat and cat", "cat", "dog", loose), { text: "dog and dog", count: 2 });
  assert.deepEqual(replaceAllInText("Cat and cat", "cat", "", strict), { text: "Cat and ", count: 1 });
  assert.deepEqual(replaceAllInText("none", "x", "y", loose), { text: "none", count: 0 });
});
