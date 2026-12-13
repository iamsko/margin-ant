// The Sidekick AI helper: edit blocks in a reply, applying them to a note, and the screen context.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdit, buildContext, splitEdits } from "../src/agent/assist.ts";

const block = (find: string, replace: string) => `<<<<<<< FIND\n${find}\n=======\n${replace}\n>>>>>>> REPLACE`;

test("splitEdits finds edit blocks between text", () => {
  const segs = splitEdits(`Fixing the typo.\n\n\`\`\`\n${block("teh cat", "the cat")}\n\`\`\`\n\nDone.`);
  assert.deepEqual(segs.map(s => s.kind), ["text", "edit", "text"]);
  assert.deepEqual((segs[1] as { edit: unknown }).edit, { find: "teh cat", replace: "the cat" });
});

test("splitEdits hides an edit that is still streaming", () => {
  const segs = splitEdits("Sure.\n<<<<<<< FIND\nold wor");
  assert.deepEqual(segs.map(s => s.kind), ["text", "pending"]);
  assert.deepEqual(splitEdits("plain").map(s => s.kind), ["text"]);
});

test("splitEdits reads an empty FIND as add-to-end", () => {
  const segs = splitEdits("<<<<<<< FIND\n\n=======\nNew line\n>>>>>>> REPLACE");
  assert.deepEqual((segs[0] as { edit: unknown }).edit, { find: "", replace: "New line" });
});

test("applyEdit replaces one exact match", () => {
  const r = applyEdit("# T\n\nteh cat sat", { find: "teh cat", replace: "the cat" });
  assert.deepEqual(r, { ok: true, md: "# T\n\nthe cat sat" });
});

test("applyEdit refuses a missing or repeated match", () => {
  assert.equal(applyEdit("a b", { find: "zzz", replace: "x" }).ok, false);
  const r = applyEdit("go go", { find: "go", replace: "x" });
  assert.equal(r.ok, false);
  assert.match((r as { why: string }).why, /2 times/);
});

test("applyEdit forgives different spacing, and appends on empty FIND", () => {
  assert.deepEqual(applyEdit("one  two\nthree", { find: "one two three", replace: "1 2 3" }), { ok: true, md: "1 2 3" });
  assert.deepEqual(applyEdit("Hello\n", { find: "", replace: "More" }), { ok: true, md: "Hello\n\nMore\n" });
});

test("buildContext tells the model what is open", () => {
  const c = buildContext("Be brief.", { note: { title: "Brakes", markdown: "Check pads", selection: "pads" }, book: { title: "Haynes", place: "Chapter 3", text: "Bleed the line.", selection: "" } });
  assert.match(c, /^Be brief\./);
  assert.match(c, /Open note: "Brakes"/);
  assert.match(c, /<selected>\npads\n<\/selected>/);
  assert.match(c, /Open book: "Haynes", Chapter 3/);
  assert.match(c, /Bleed the line\./);
  assert.match(c, /<<<<<<< FIND/);
  assert.match(buildContext("", { note: null, book: null }), /No note is open/);
});

import { keywords, readQuiz, takePointers } from "../src/agent/assist.ts";

test("a quiz block becomes a question with options", () => {
  const quiz = '{"question":"Which wheel first?","options":["Nearest","Furthest"],"answer":1,"why":"Longest line first."}';
  const segs = splitEdits("Here you go.\n\n```quiz\n" + quiz + "\n```");
  assert.deepEqual(segs.map(s => s.kind), ["text", "quiz"]);
  assert.equal((segs[1] as { quiz: { answer: number } }).quiz.answer, 1);
  assert.equal(readQuiz('{"question":"x","options":["a"],"answer":0}'), null);
  assert.equal(readQuiz('{"question":"x","options":["a","b"],"answer":5}'), null);
  assert.equal(readQuiz("not json"), null);
  assert.deepEqual(splitEdits("```quiz\n{\"question\":").map(s => s.kind), ["pending"]);
});

test("a new note block carries its title and Markdown", () => {
  const segs = splitEdits("Made one.\n<<<<<<< NEW NOTE: Brake bleed\n## Steps\n- [ ] Open the bleeder\n>>>>>>> END\nDone.");
  assert.deepEqual(segs.map(s => s.kind), ["text", "note", "text"]);
  const n = segs[1] as { title: string; md: string };
  assert.equal(n.title, "Brake bleed");
  assert.equal(n.md, "## Steps\n- [ ] Open the bleeder");
});

test("edits and new notes can share one reply, in order", () => {
  const reply = "<<<<<<< FIND\na\n=======\nb\n>>>>>>> REPLACE\nThen:\n<<<<<<< NEW NOTE: T\nx\n>>>>>>> END";
  assert.deepEqual(splitEdits(reply).map(s => s.kind), ["edit", "text", "note"]);
});

test("pointers to notes and books are pulled out of the text", () => {
  const r = takePointers("See [[note:abc-1|Brake bleed]] and [[book:b2|Haynes]].");
  assert.equal(r.text, "See ⟦0⟧ and ⟦1⟧.");
  assert.deepEqual(r.pointers, [{ kind: "note", id: "abc-1", title: "Brake bleed" }, { kind: "book", id: "b2", title: "Haynes" }]);
});

test("keywords drop filler words", () => {
  assert.deepEqual(keywords("Where did I write about the brake bleeding order?"), ["write", "brake", "bleeding", "order"]);
});

test("the context tells the helper about the library only when allowed", () => {
  const base = { note: null, book: null };
  assert.match(buildContext("", base), /switch on All notes/);
  const c = buildContext("", { ...base, library: { notes: [{ id: "n1", title: "Brakes", where: "Cars / Repairs" }], found: [{ id: "n1", title: "Brakes", text: "Bleed it." }], books: [{ id: "b1", title: "Haynes", author: "" }] } });
  assert.match(c, /n1 \| Brakes \| Cars \/ Repairs/);
  assert.match(c, /<note id="n1" title="Brakes">\nBleed it\./);
  assert.match(c, /b1 \| Haynes \| unknown/);
  assert.match(c, /marginant:\/\/note\/NOTE-ID/);
  assert.doesNotMatch(c, /switch on All notes/);
});

import { describeAction, readAction } from "../src/agent/assist.ts";

test("actions are read from JSON and checked", () => {
  assert.deepEqual(readAction('{"do":"template.create","name":"A","md":"## A"}'), { do: "template.create", name: "A", md: "## A" });
  assert.equal(readAction('{"do":"template.create","name":"A"}'), null);
  assert.equal(readAction('{"do":"launch.missiles"}'), null);
  assert.equal(readAction('{"do":"theme.set","theme":"purple"}'), null);
  assert.equal(readAction('{"do":"note.pin"}'), null);
  assert.ok(readAction('{"do":"note.pin","pinned":true}'));
  assert.equal(readAction("nope"), null);
});

test("an action block becomes a card, and a half-written one waits", () => {
  const block = '```action\n{"do":"note.rename","title":"Brakes"}\n```';
  assert.deepEqual(splitEdits(`Renaming.\n${block}`).map(s => s.kind), ["text", "action"]);
  assert.deepEqual(splitEdits('```action\n{"do":"note.ren').map(s => s.kind), ["pending"]);
  assert.deepEqual(splitEdits('```action\n{"do":"bogus"}\n```').map(s => s.kind), ["text"]);
  assert.equal(describeAction({ do: "note.delete" }), "Move this note to the Trash");
  assert.equal(describeAction({ do: "note.pin", pinned: true, id: "x" }), "Pin that note");
  assert.match(describeAction({ do: "folder.create", name: "Cars", space: "Garage" }), /“Cars” in “Garage”/);
});

test("templates are always shown to the helper", () => {
  const c = buildContext("", { note: null, book: null, templates: [{ name: "Brake bleed", md: "- [ ] a" }] });
  assert.match(c, /<template name="Brake bleed">\n- \[ \] a\n<\/template>/);
  assert.match(c, /"do":"template.create"/);
});

test("with All notes on the helper sees the current space's folders and may organise them", () => {
  const folders = [{ name: "Repairs", space: "Cars", current: true }, { name: "Recipes", space: "Home" }];
  const on = buildContext("", { note: null, book: null, folders, library: { notes: [], found: [], books: [] } });
  assert.match(on, /Folders in the current space \("Cars"\)\nRepairs/);
  assert.match(on, /Home \/ Recipes/);
  assert.match(on, /folder\.create \{name\}/);
  const off = buildContext("", { note: null, book: null, folders });
  assert.doesNotMatch(off, /Repairs/);
  assert.match(off, /switch on All notes/);
});

test("bulk, whole-note and cleanup actions are understood", () => {
  assert.deepEqual(readAction('{"do":"note.write","md":""}'), { do: "note.write", md: "" });
  assert.equal(readAction('{"do":"note.write"}'), null);
  assert.equal(readAction('{"do":"note.write","md":"x","mode":"swap"}'), null);
  assert.ok(readAction('{"do":"note.delete","all":true}'));
  assert.ok(readAction('{"do":"note.delete","ids":["a","b"]}'));
  assert.equal(readAction('{"do":"note.delete","ids":[1]}'), null);
  assert.equal(describeAction({ do: "note.delete", all: true }), "Move every note to the Trash");
  assert.equal(describeAction({ do: "note.delete", ids: ["a", "b", "c"] }), "Move 3 notes to the Trash");
  assert.equal(describeAction({ do: "note.write", md: "" }), "Clear everything in this note");
  assert.equal(describeAction({ do: "note.write", md: "x", mode: "append" }), "Add this to the end of this note");
  assert.match(describeAction({ do: "trash.empty" }), /cannot be undone/);
  assert.match(describeAction({ do: "folder.delete", folder: "Old" }), /notes go to the Trash/);
  const c = buildContext("", { note: null, book: null });
  assert.match(c, /Never refuse or ask for permission first/);
  assert.match(c, /all: true/);
});

test("a skill tree action needs a title and well-formed skills", () => {
  const ok = readAction('{"do":"board.tree","title":"Auto electrics","nodes":[{"id":"a","label":"Safety"},{"id":"b","label":"Meter","needs":["a"]}]}');
  assert.equal(ok?.do, "board.tree");
  assert.match(describeAction(ok!), /Auto electrics.*2 skills/);
  assert.equal(readAction('{"do":"board.tree","title":"T","nodes":[]}'), null);
  assert.equal(readAction('{"do":"board.tree","title":"T","nodes":[{"id":"a"}]}'), null);
});

test("the helper can make a note in a folder from a template, even with no note open", () => {
  const a = readAction('{"do":"note.create","title":"Basics","folder":"Car basics","template":"Brake bleed"}');
  assert.equal(a?.do, "note.create");
  assert.equal(readAction('{"do":"note.create"}'), null);
  assert.match(buildContext("", {} as never), /note\.create/);
});
