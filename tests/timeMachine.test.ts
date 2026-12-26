// The time machine: what is new between two versions, and the names on its line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addedRanges, dayMarks, timeLabel, type DocNode } from "../src/lib/timeMachine.ts";

/** A page of paragraphs, laid out the way the editor counts positions. */
const page = (...texts: string[]): DocNode => ({
  isTextblock: false, textContent: texts.join(""), nodeSize: 0,
  descendants(visit) { let pos = 0; for (const t of texts) { visit({ isTextblock: true, textContent: t, nodeSize: t.length + 2, descendants() {} }, pos); pos += t.length + 2; } },
});
const words = (before: string[], now: string[]) => {
  const flat = now.map((t) => ` ${t} `).join("");
  return addedRanges(page(...before), page(...now)).map(([a, b]) => flat.slice(a, b));
};

test("nothing new, nothing marked", () => assert.deepEqual(words(["One.", "Two."], ["One.", "Two."]), []));
test("a new paragraph is marked whole, the others not at all", () => assert.deepEqual(words(["One.", "Two."], ["One.", "Something fresh.", "Two."]), ["Something fresh."]));
test("a sentence that grew marks only the part that grew", () => assert.deepEqual(words(["Clean the strap."], ["Clean the ground strap."]), ["ground "]));
test("words added at the end are marked", () => assert.deepEqual(words(["I need"], ["I need one focus."]), [" one focus."]));
test("taking words away marks nothing", () => assert.deepEqual(words(["One two three.", "Gone."], ["One three."]), []));
test("moving a paragraph is not news", () => assert.deepEqual(words(["A line.", "B line."], ["B line.", "A line."]), []));
test("a first version with an empty page before it is all new", () => assert.deepEqual(words([""], ["Hello."]), ["Hello."]));

test("recent days have names, older ones a date", () => {
  const now = new Date(2026, 11, 24, 12);
  assert.equal(timeLabel(new Date(2026, 11, 24, 8, 5).toISOString(), now, "en-US").day, "Today");
  assert.equal(timeLabel(new Date(2026, 11, 23, 23, 59).toISOString(), now, "en-US").day, "Yesterday");
  assert.match(timeLabel(new Date(2026, 9, 3).toISOString(), now, "en-US").day, /October 3/);
  assert.match(timeLabel(new Date(2025, 9, 3).toISOString(), now, "en-US").day, /2025/);
});

test("each day is marked once, and names never crowd", () => {
  const stamps = Array.from({ length: 60 }, (_, i) => new Date(2026, 10, 1 + Math.floor(i / 2), 9 + (i % 2)).toISOString());
  const marks = dayMarks(stamps, "en-US");
  assert.equal(marks.length, 30);
  const named = marks.filter((m) => m.show).map((m) => m.index);
  assert.ok(named.length <= 7 && named[0] === 0);
});
