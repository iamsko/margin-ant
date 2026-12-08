// Switching between Rich and Split must not blank callouts, note links, pictures or code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { markdownToHtml } from "../src/lib/markdown.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the regression note holds every block the report names, and the other custom ones", () => {
  const html = markdownToHtml(read("./fixtures/editor-blocks.md"));
  for (const block of [/<h1>Fixture heading/, /data-callout="note"/, /data-type="taskList"/, /<table/, /<pre/, /<img/]) {
    assert.match(html, block);
  }
});

// TipTap's React view draws callouts, note links, pictures and code blocks separately from
// the text. If its <EditorContent> is replaced by another one in the same update, the new one
// never draws them, and they stay blank until another note is opened.
test("the note editor keeps one view of the note, so a mode change never replaces it", () => {
  const editor = read("../src/components/NoteEditor.tsx");
  assert.equal(editor.match(/<EditorContent\b/g)?.length, 1);
});
