// The notes list: sort order, date groups, short times and the one-line preview.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanExcerpt, dayGroup, groupByDay, readSort, rowTime, sortNotes, splitMatches, spaceFor, readGaps, layoutSpots, readSpots, settle } from "../src/components/noteListModel.ts";

const NOW = new Date(2026, 11, 6, 15, 30); // 6 Dec 2026, local time
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).toISOString();

test("a saved sort is read back, and anything odd means manual", () => {
  assert.equal(readSort("edited"), "edited");
  assert.equal(readSort("title"), "title");
  assert.equal(readSort("zigzag"), "manual");
  assert.equal(readSort(null), "manual");
});

test("manual keeps the dragged order; the others sort without touching the list", () => {
  const notes = [
    { title: "banana", updated_at: at(2026, 12, 1) },
    { title: "Apple", updated_at: at(2026, 12, 5) },
    { title: "", updated_at: at(2026, 12, 3) },
  ];
  assert.equal(sortNotes(notes, "manual"), notes);
  assert.deepEqual(sortNotes(notes, "edited").map(n => n.title), ["Apple", "", "banana"]);
  assert.deepEqual(sortNotes(notes, "title").map(n => n.title), ["Apple", "banana", ""]);
  assert.deepEqual(notes.map(n => n.title), ["banana", "Apple", ""]);
});

test("days are grouped by the calendar, not by 24 hour blocks", () => {
  assert.equal(dayGroup(at(2026, 12, 6, 0), NOW), "Today");
  assert.equal(dayGroup(at(2026, 12, 5, 23), NOW), "Yesterday");
  assert.equal(dayGroup(at(2026, 12, 4), NOW), "Previous 7 days");
  assert.equal(dayGroup(at(2026, 11, 30), NOW), "Previous 7 days");
  assert.equal(dayGroup(at(2026, 11, 29), NOW), "Earlier");
  assert.equal(dayGroup(at(2026, 12, 9), NOW), "Today"); // a clock set ahead is not "Earlier"
  assert.equal(dayGroup("not a date", NOW), "Earlier");
});

test("neighbours in one group share a heading and the order is kept", () => {
  const notes = [
    { id: 1, updated_at: at(2026, 12, 6) }, { id: 2, updated_at: at(2026, 12, 6, 8) },
    { id: 3, updated_at: at(2026, 12, 5) }, { id: 4, updated_at: at(2026, 10, 1) },
  ];
  const groups = groupByDay(notes, NOW);
  assert.deepEqual(groups.map(g => [g.label, g.notes.map(n => n.id)]), [["Today", [1, 2]], ["Yesterday", [3]], ["Earlier", [4]]]);
});

test("a row time is short: a clock time, a weekday or a date", () => {
  assert.equal(rowTime(at(2026, 12, 6, 14), NOW, "en-US"), "2:00 PM");
  assert.equal(rowTime(at(2026, 12, 3), NOW, "en-US"), "Thu");
  assert.equal(rowTime(at(2026, 11, 5), NOW, "en-US"), "Nov 5");
  assert.equal(rowTime(at(2025, 11, 5), NOW, "en-US"), "Nov 5, 2025");
  assert.equal(rowTime("nope", NOW), "");
});

test("the preview drops the title and list marks, and says so when there is nothing", () => {
  assert.equal(cleanExcerpt("Trip", "Trip Book the flights early"), "Book the flights early");
  assert.equal(cleanExcerpt("Trip", "- [ ] Book the flights"), "Book the flights");
  assert.equal(cleanExcerpt("Trip", "## 1. Packing list"), "Packing list");
  assert.equal(cleanExcerpt("Welcome", "  Hello\n\n  there  "), "Hello there");
  assert.equal(cleanExcerpt("Trip", "Trip"), "No text yet");
  assert.equal(cleanExcerpt("", ""), "No text yet");
});

test("search words are split out of a row's text, ignoring case and regex marks", () => {
  assert.deepEqual(splitMatches("Trip to Rome", "rome"), [{ text: "Trip to ", hit: false }, { text: "Rome", hit: true }]);
  assert.deepEqual(splitMatches("a.b a", "a."), [{ text: "a.", hit: true }, { text: "b a", hit: false }]);
  assert.deepEqual(splitMatches("Hello", ""), [{ text: "Hello", hit: false }]);
  assert.deepEqual(splitMatches("", "x"), [{ text: "", hit: false }]);
});

test("the space left by a drop is measured from the neighbour and kept sane", () => {
  const rect = { top: 100, bottom: 140 };
  assert.equal(spaceFor(190, rect, true), 50);
  assert.equal(spaceFor(60, rect, false), 40);
  assert.equal(spaceFor(120, rect, true), 0);
  assert.equal(spaceFor(900, rect, true), 760);
  assert.equal(spaceFor(9000, rect, true), 1500);
});

test("saved gaps are read back, junk is ignored", () => {
  assert.deepEqual(readGaps('{"a":30,"b":-4,"c":"x","d":999}'), { a: 30, d: 999 });
  assert.deepEqual(readGaps("not json"), {});
  assert.deepEqual(readGaps(null), {});
});

test("notes keep their saved spot and new ones stack under everything", () => {
  const spots = layoutSpots(["a", "b", "c"], { b: { x: 10, y: 300 } });
  assert.deepEqual(spots.b, { x: 10, y: 300 });
  assert.deepEqual(spots.a, { x: 0, y: 362 });
  assert.deepEqual(spots.c, { x: 0, y: 424 });
  assert.deepEqual(layoutSpots(["a", "b"], {}), { a: { x: 0, y: 0 }, b: { x: 0, y: 62 } });
  assert.deepEqual(readSpots('{"a":{"x":4.4,"y":-9},"b":{"x":"q","y":1},"c":5,"d":{"x":-900,"y":2}}'), { a: { x: 0, y: 0 }, d: { x: 0, y: 2 } });
  assert.equal(layoutSpots(["a"], { a: { x: 0, y: 99999 } }).a.y, 600);
  assert.deepEqual(readSpots("nope"), {});
});

test("a note dropped on another lands beside it, never on top", () => {
  assert.equal(settle(300, [0, 62]), 300);
  assert.equal(settle(65, [0, 62, 124]), 186);
  assert.equal(settle(30, [0, 200]), 62);
  assert.equal(settle(10, [62]), 0);
  assert.equal(settle(-50, []), 0);
});
