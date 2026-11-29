// Notes copied from Obsidian arrive as plain Markdown text. They must show as formatted notes,
// while ordinary text, web pages and code must paste exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml } from "../src/lib/markdown.ts";
import { markdownPasteHtml } from "../src/lib/markdownPaste.ts";
import { resolveLinkedNote } from "../src/lib/noteLink.ts";

const paste = (text: string, extra: { html?: string; codeEditor?: string } = {}) => markdownPasteHtml({ text, ...extra });

const OBSIDIAN = `# 01. Indian Economy

> [!info] Chapter Map
> This chapter boils down to **6 logical stories**:
> 1. The Great Sectoral Flip
> 2. The Agriculture Paradox`;

test("a note copied from Obsidian is shown formatted", () => {
  const html = paste(OBSIDIAN)!;
  assert.match(html, /<h1>01\. Indian Economy<\/h1>/);
  assert.match(html, /<div data-callout="note"><p><strong>Chapter Map<\/strong><\/p>/);
  assert.match(html, /<strong>6 logical stories<\/strong>/);
  assert.match(html, /<ol><li><p>The Great Sectoral Flip<\/p><\/li>/);
});

test("single line breaks are kept, as Obsidian shows them", () => {
  const html = paste("## Sectors\nPrimary is farming.\nSecondary is industry.")!;
  assert.match(html, /<p>Primary is farming\.<br>Secondary is industry\.<\/p>/);
});

test("Windows line endings are understood", () => {
  assert.match(paste("# Title\r\n\r\nText")!, /<h1>Title<\/h1><p>Text<\/p>/);
});

test("properties at the top of an Obsidian note stay readable", () => {
  const html = paste("---\ntags: [economy]\nstatus: draft\n---\n# Title")!;
  assert.match(html, /<pre><code class="language-yaml">tags: \[economy\]\nstatus: draft<\/code><\/pre><h1>Title<\/h1>/);
});

test("a single formatted line is shown formatted", () => {
  assert.match(paste("This is **important** today")!, /<strong>important<\/strong>/);
  assert.match(paste("Read [[Economy basics]] first")!, /data-wiki-link/);
});

test("ordinary text is left alone", () => {
  for (const text of [
    "Hello there.\nSee you tomorrow.",
    "I paid 5 * 3 * 2 for it",
    "if a == b == c then stop",
    "2 ** 8 ** 2 is large",
    "- only one dash line",
    "Call me #today",
    "",
  ]) assert.equal(paste(text), null, JSON.stringify(text));
});

test("program code is not turned into headings and paragraphs", () => {
  assert.equal(paste("#!/bin/sh\n# say hello\necho hello"), null);
  assert.equal(paste("# load the tools\nimport os\nimport sys\ndef main():\n    pass"), null);
});

test("formatted text from a web page keeps its own formatting", () => {
  assert.equal(paste("# Title", { html: "<h1>Title</h1>" }), null);
});

test("Markdown copied from a code editor is shown formatted, other code is not", () => {
  const html = "<div><span># Title</span></div>";
  assert.match(paste("# Title", { html, codeEditor: '{"mode":"markdown"}' })!, /<h1>Title<\/h1>/);
  assert.equal(paste("# Title", { html, codeEditor: '{"mode":"python"}' }), null);
  assert.equal(paste("# Title", { html, codeEditor: "not json" }), null);
});

test("Obsidian's callout kinds and fold marks are understood", () => {
  const kinds: Record<string, string> = {
    abstract: "note", todo: "note", example: "note", mytype: "note",
    success: "tip", hint: "tip", question: "important", faq: "important",
    bug: "warning", failure: "warning", attention: "warning", cite: "quote",
  };
  for (const [kind, shown] of Object.entries(kinds)) {
    const html = markdownToHtml(`> [!${kind}]- Heading\n> Body`);
    assert.equal(html, `<div data-callout="${shown}"><p><strong>Heading</strong></p><p>Body</p></div>`, kind);
  }
});

test("a picture that stayed in Obsidian is left as its name, not made into a note link", () => {
  assert.equal(markdownToHtml("![[photo.png]]"), "<p>![[photo.png]]</p>");
});

test("signs used in sums are not taken as formatting", () => {
  assert.equal(markdownToHtml("a == b == c and 2 ** 8 ** 2"), "<p>a == b == c and 2 ** 8 ** 2</p>");
  assert.match(markdownToHtml("==Gini== and **bold text**"), /<mark[^>]*>Gini<\/mark> and <strong>bold text<\/strong>/);
});

test("a note link finds its note by name when it carries no identifier", () => {
  const notes = [{ id: "n1", title: "Economy basics" }, { id: "n2", title: "Fisheries" }];
  assert.equal(resolveLinkedNote(notes, "n2", "Anything")?.id, "n2");
  assert.equal(resolveLinkedNote(notes, "", "economy BASICS")?.id, "n1");
  // Obsidian writes [[Note|words to show]], so the second part is not an identifier.
  assert.equal(resolveLinkedNote(notes, "the basics", "Economy basics")?.id, "n1");
  assert.equal(resolveLinkedNote(notes, "", "Fisheries#Ponds")?.id, "n2");
  assert.equal(resolveLinkedNote(notes, "", "Missing"), null);
});
