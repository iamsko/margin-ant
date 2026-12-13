// Private words stay in the note but never reach a model; model writes cannot lose them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasPrivate, keepPrivate, redactPrivate, restorePrivate, splitPrivate, PRIVATE_TOKEN } from "../src/lib/privateText.ts";
import { applyEdit, buildContext } from "../src/agent/assist.ts";
import { markdownToHtml } from "../src/lib/markdown.ts";

const SECRET = "hunter2";

test("a private span becomes [private]", () => {
  assert.equal(redactPrivate(`Wifi: <span data-private="true">${SECRET}</span> ok`), "Wifi: [private] ok");
});

test("text without private spans is unchanged", () => {
  const md = "Plain **bold** <mark data-color=\"#fff\">x</mark> <span class=\"a\">y</span>";
  assert.equal(redactPrivate(md), md);
  assert.equal(hasPrivate(md), false);
  assert.equal(redactPrivate(""), "");
});

test("odd attribute order, quotes and case are caught", () => {
  for (const open of [
    `<span class="x" data-private="true">`,
    `<span data-private='true'>`,
    `<span data-private=true>`,
    `<span data-private>`,
    `<SPAN Data-Private="TRUE" class="p">`,
    `<span\n  data-private="true"\n>`,
  ]) {
    const out = redactPrivate(`a ${open}${SECRET}</span> b`);
    assert.equal(out, "a [private] b", open);
  }
});

test("multi-line spans and marks inside are hidden whole", () => {
  const md = `Before <span data-private="true">line one  \n**${SECRET}** <mark data-color="#fef08a">x</mark>\nmore</span> after`;
  const out = redactPrivate(md);
  assert.equal(out, "Before [private] after");
  assert.ok(!out.includes(SECRET));
});

test("nested spans inside a private span do not end it early", () => {
  const md = `<span data-private="true">a <span class="inner">b</span> ${SECRET}</span>!`;
  assert.equal(redactPrivate(md), "[private]!");
});

test("several spans, including in HTML, each become [private]", () => {
  const html = `<p>A <span data-private="true">one</span> and <span data-private="true">two</span></p>`;
  assert.equal(redactPrivate(html), "<p>A [private] and [private]</p>");
});

test("an unclosed or cut-off private span hides everything after it", () => {
  const cut = `Start <span data-private="true">${SECRET} and the rest`;
  assert.equal(redactPrivate(cut), "Start [private]");
});

test("a data-private-like class name is not private", () => {
  assert.equal(redactPrivate(`<span data-privateish="1">x</span>`), `<span data-privateish="1">x</span>`);
});

test("restorePrivate puts the words back in order", () => {
  const md = `A <span data-private="true">one</span> B <span data-private="true">two</span>`;
  const view = splitPrivate(md);
  assert.equal(view.text, "A [private] B [private]");
  const back = restorePrivate("New A [private] then B [private].", view.slots);
  assert.deepEqual(back, { ok: true, md: `New A <span data-private="true">one</span> then B <span data-private="true">two</span>.` });
});

test("a write that drops or adds a [private] is refused", () => {
  const md = `x <span data-private="true">${SECRET}</span>`;
  assert.equal(keepPrivate(md, "x").ok, false);
  assert.equal(keepPrivate(md, "[private] [private]").ok, false);
  assert.equal(keepPrivate(md, "y [private]").ok, true);
});

test("notes with no private words accept any write, even literal [private]", () => {
  assert.deepEqual(keepPrivate("plain [private] words", "rewritten"), { ok: true, md: "rewritten" });
});

test("a literal [private] in the note keeps its place beside real spans", () => {
  const md = `say [private] then <span data-private="true">${SECRET}</span>`;
  const view = splitPrivate(md);
  assert.equal(view.slots.length, 2);
  const back = restorePrivate("Say [private], then [private]", view.slots);
  assert.ok(back.ok && back.md === `Say [private], then <span data-private="true">${SECRET}</span>`);
});

test("applyEdit works on what the AI saw and keeps the secret", () => {
  const md = `Router\nPassword: <span data-private="true">${SECRET}</span>\nEnd`;
  const done = applyEdit(md, { find: "Password: [private]", replace: "Wifi password: [private]" });
  assert.deepEqual(done, { ok: true, md: `Router\nWifi password: <span data-private="true">${SECRET}</span>\nEnd` });
  assert.equal(applyEdit(md, { find: "Password: [private]", replace: "Password: gone" }).ok, false);
  assert.equal(applyEdit(md, { find: "End", replace: "Fin" }).ok, true);
  assert.equal(applyEdit(md, { find: SECRET, replace: "x" }).ok, false);
});

test("buildContext never shows private words in the note, templates or library", () => {
  const sys = buildContext("", {
    note: { title: "T", markdown: `pw <span data-private="true">${SECRET}</span>`, selection: "" },
    book: null,
    templates: [{ name: "t", md: `<span data-private="true">${SECRET}</span>` }],
    library: { notes: [], found: [{ id: "1", title: "n", text: `<span data-private="true">${SECRET}</span>` }], books: [] },
  });
  assert.ok(!sys.includes(SECRET));
  assert.ok(sys.includes(PRIVATE_TOKEN));
});

test("markdown keeps private spans as private HTML, with marks inside", () => {
  const html = markdownToHtml(`Code: <span data-private="true">**${SECRET}** ==hi==</span> done`);
  assert.match(html, /<span data-private="true" class="private-text">/);
  assert.ok(html.includes(`<strong>${SECRET}</strong>`));
  assert.ok(html.includes("<mark"));
  assert.ok(html.trimEnd().endsWith("done</p>"));
});

test("pasting Markdown with private text keeps it private", async () => {
  const { markdownPasteHtml } = await import("../src/lib/markdownPaste.ts");
  const html = markdownPasteHtml({ text: `pin <span data-private="true">${SECRET}</span>`, html: "" });
  assert.ok(html && html.includes(`<span data-private="true" class="private-text">${SECRET}</span>`));
});
