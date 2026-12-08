// The Calendar's Journal: counting words, naming days and the month around a page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayLabel, monthBounds, placeholderFor, wordCount } from "../src/calendar/journalModel.ts";

test("wordCount counts words across lines and ignores extra spaces", () => {
  assert.equal(wordCount(""), 0);
  assert.equal(wordCount("   \n  "), 0);
  assert.equal(wordCount("one"), 1);
  assert.equal(wordCount("  one two\n\nthree   four "), 4);
});

test("dayLabel names today, yesterday and tomorrow, and nothing else", () => {
  assert.equal(dayLabel("2026-12-05", "2026-12-05"), "Today");
  assert.equal(dayLabel("2026-12-04", "2026-12-05"), "Yesterday");
  assert.equal(dayLabel("2026-12-06", "2026-12-05"), "Tomorrow");
  assert.equal(dayLabel("2026-11-05", "2026-12-05"), null);
  // Across a month and a year.
  assert.equal(dayLabel("2026-12-31", "2027-01-01"), "Yesterday");
});

test("monthBounds gives the first and last day of the month", () => {
  assert.deepEqual(monthBounds("2026-02-14"), ["2026-02-01", "2026-02-28"]);
  assert.deepEqual(monthBounds("2028-02-03"), ["2028-02-01", "2028-02-29"]);
  assert.deepEqual(monthBounds("2026-12-05"), ["2026-12-01", "2026-12-31"]);
});

test("placeholderFor fits the day being written", () => {
  assert.equal(placeholderFor("2026-12-05", "2026-12-05"), "Write about today…");
  assert.equal(placeholderFor("2026-12-01", "2026-12-05"), "Write about this day…");
  assert.equal(placeholderFor("2026-12-09", "2026-12-05"), "Write ahead…");
});
