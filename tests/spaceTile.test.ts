// What the Spaces page says about each space: its latest page, how lively it is, and the recent notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ago, recentNotes, spaceFacts, TEMPLATES } from "../src/lib/spaceTile.ts";

const note = (id: string, space: string, updated: string, title = id) => ({ id, space_id: space, title, excerpt: `About ${id}`, updated_at: updated });
const now = Date.parse("2026-12-05T12:00:00Z");

test("time since is short and plain", () => {
  assert.equal(ago("2026-12-05T11:59:40Z", now), "just now");
  assert.equal(ago("2026-12-05T11:15:00Z", now), "45 min ago");
  assert.equal(ago("2026-12-05T07:00:00Z", now), "5 h ago");
  assert.equal(ago("2026-12-04T09:00:00Z", now), "yesterday");
  assert.equal(ago("2026-11-30T12:00:00Z", now), "5 days ago");
  assert.equal(ago("2026-10-01T12:00:00Z", now), "Oct 1");
  assert.equal(ago("2025-10-01T12:00:00Z", now), "Oct 2025");
  assert.equal(ago("nonsense", now), "");
});

test("each space knows its newest page and its note count", () => {
  const facts = spaceFacts([note("a", "s1", "2026-12-01T00:00:00Z"), note("b", "s1", "2026-12-03T00:00:00Z"), note("c", "s2", "2026-11-01T00:00:00Z")]);
  assert.deepEqual([facts.get("s1")?.latest.id, facts.get("s1")?.count], ["b", 2]);
  assert.equal(facts.get("s2")?.count, 1);
  assert.equal(facts.get("s3"), undefined);
});

test("recent notes are the newest few, leaving out spaces that are put away", () => {
  const notes = [note("a", "s1", "2026-12-01T00:00:00Z"), note("b", "s2", "2026-12-04T00:00:00Z"), note("c", "s1", "2026-12-03T00:00:00Z"), note("d", "old", "2026-12-05T00:00:00Z")];
  assert.deepEqual(recentNotes(notes, 2, new Set(["old"])).map(n => n.id), ["b", "c"]);
});

test("templates are folders to start with, and blank has none", () => {
  assert.deepEqual(TEMPLATES.find(t => t.id === "blank")?.folders, []);
  assert.ok(TEMPLATES.every(t => t.folders.every(f => f.trim() === f && f.length > 0)));
  assert.equal(new Set(TEMPLATES.map(t => t.id)).size, TEMPLATES.length);
});
