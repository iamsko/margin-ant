// The title box must never be refilled by the app's own save while someone is typing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isOwnTitle, savedTitle } from "../src/lib/noteTitle.ts";

test("an empty box is saved under the stand-in name", () => {
  assert.equal(savedTitle("   "), "Untitled Note");
  assert.equal(savedTitle("  Homework "), "Homework");
});

test("the stand-in name coming back from a save leaves an emptied box empty", () => {
  assert.equal(isOwnTitle("Untitled Note", ""), true);
});

test("a trimmed title coming back keeps the space the person just typed", () => {
  assert.equal(isOwnTitle("My", "My "), true);
});

test("a rename made elsewhere replaces the box", () => {
  assert.equal(isOwnTitle("Biology", "Homework"), false);
});
