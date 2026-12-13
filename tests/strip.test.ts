// The strip at the top of a space: its limits, its changes and how a saved one is read back.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_STICKIES, MAX_TEXT, MAX_TODOS, addSticky, addTodo, canAddTodo, clearDone, editSticky, editTodo, emptyStrip, isEmpty,
  moveSticky, nextTone, parseStrip, tiltFor, TONES, removeSticky, setFolded, stripStoreName, toggleTodo, toneSticky,
} from "../src/strip/model.ts";

test("a space's strip is saved under a safe file name", () => {
  assert.equal(stripStoreName("AB-12_cd"), "strip-ab-12_cd");
  assert.equal(stripStoreName("a/b c.d"), "strip-abcd");
  assert.equal(stripStoreName("///"), "strip-none");
});

test("there are only three priorities, and an empty line adds nothing", () => {
  let s = emptyStrip();
  s = addTodo(s, "   ", "x");
  assert.equal(s.todos.length, 0);
  for (let i = 0; i < 5; i++) s = addTodo(s, `Thing ${i}`, `t${i}`);
  assert.equal(s.todos.length, MAX_TODOS);
  assert.equal(canAddTodo(s), false);
  assert.equal(s.todos[0].text, "Thing 0");
});

test("ticking, editing and clearing priorities", () => {
  let s = addTodo(addTodo(emptyStrip(), "One", "a"), "Two", "b");
  s = toggleTodo(s, "a");
  assert.equal(s.todos[0].done, true);
  s = clearDone(s);
  assert.deepEqual(s.todos.map(t => t.id), ["b"]);
  assert.equal(canAddTodo(s), true);
  s = editTodo(s, "b", "  Two   changed ");
  assert.equal(s.todos[0].text, "Two changed");
  s = editTodo(s, "b", "  ");
  assert.equal(s.todos.length, 0);
  assert.equal(clearDone(s), s);
});

test("notes are cut to a short length and take turns at colour", () => {
  let s = addSticky(emptyStrip(), "x".repeat(500), "a");
  assert.equal(s.stickies[0].text.length, MAX_TEXT);
  assert.equal(s.stickies[0].tone, "yellow");
  s = addSticky(s, "Second", "b");
  assert.equal(s.stickies[1].tone, nextTone("yellow"));
  s = addSticky(s, "Chosen", "c", "grey");
  assert.equal(s.stickies[2].tone, "grey");
  assert.equal(addSticky(s, "", "d"), s);
});

test("a note can be edited, recoloured, moved and removed", () => {
  let s = emptyStrip();
  for (const id of ["a", "b", "c"]) s = addSticky(s, id.toUpperCase(), id);
  s = toneSticky(s, "a", "blue");
  assert.equal(s.stickies[0].tone, "blue");
  s = toneSticky(s, "a");
  assert.equal(s.stickies[0].tone, "grey");
  s = toneSticky(s, "a");
  assert.equal(s.stickies[0].tone, "pink");
  s = toneSticky(s, "a");
  assert.equal(s.stickies[0].tone, "yellow");
  s = toneSticky(s, "a", "grey");
  s = moveSticky(s, "c", "a");
  assert.deepEqual(s.stickies.map(x => x.id), ["c", "a", "b"]);
  assert.equal(moveSticky(s, "c", "c"), s);
  assert.equal(moveSticky(s, "zz", "a"), s);
  s = editSticky(s, "b", "Bee");
  assert.equal(s.stickies[2].text, "Bee");
  s = editSticky(s, "b", "");
  assert.deepEqual(s.stickies.map(x => x.id), ["c", "a"]);
  s = removeSticky(s, "c");
  assert.deepEqual(s.stickies.map(x => x.id), ["a"]);
});

test("there is a limit on notes", () => {
  let s = emptyStrip();
  for (let i = 0; i < MAX_STICKIES + 5; i++) s = addSticky(s, `n${i}`, `id${i}`);
  assert.equal(s.stickies.length, MAX_STICKIES);
});

test("a saved strip is read back, and bad data is dropped", () => {
  assert.deepEqual(parseStrip(null), emptyStrip());
  assert.deepEqual(parseStrip("not json"), emptyStrip());
  assert.deepEqual(parseStrip("[1,2]"), emptyStrip());
  const good = parseStrip(JSON.stringify({
    todos: [{ id: "a", text: "Keep", done: true }, { id: "a", text: "Duplicate id" }, { id: "b", text: "" }, { id: 3, text: "No id" }, { id: "c", text: "Two" }, { id: "d", text: "Three" }, { id: "e", text: "Too many" }],
    stickies: [{ id: "s1", text: "Note", tone: "green" }, { id: "s2", text: "Odd tone", tone: "purple" }, { text: "no id" }, { id: "s3", text: "Rose", tone: "pink" }],
    folded: true,
  }));
  assert.deepEqual(good.todos.map(t => t.id), ["a", "c", "d"]);
  assert.equal(good.todos[0].done, true);
  assert.deepEqual(good.stickies.map(x => [x.id, x.tone]), [["s1", "green"], ["s2", "yellow"], ["s3", "pink"]]);
  assert.equal(good.folded, true);
});

test("folding and emptiness", () => {
  const s = emptyStrip();
  assert.equal(isEmpty(s), true);
  assert.equal(setFolded(s, false), s);
  assert.equal(setFolded(s, true).folded, true);
  assert.equal(isEmpty(addSticky(s, "x", "a")), false);
});

test("pink joins the colour turns at the end", () => {
  assert.deepEqual(TONES, ["yellow", "green", "blue", "grey", "pink"]);
  assert.equal(nextTone("grey"), "pink");
  assert.equal(nextTone("pink"), "yellow");
});

test("each note leans a little, the same way every time", () => {
  const ids = ["a", "b", "note-1", "f3c9a1e2-55aa-4c1d-9e1f-000000000001", ""];
  for (const id of ids) {
    const t = tiltFor(id);
    assert.ok(t >= -1.5 && t <= 1.5, `${id} -> ${t}`);
    assert.equal(tiltFor(id), t);
  }
  assert.ok(new Set(ids.map(tiltFor)).size > 2);
});
