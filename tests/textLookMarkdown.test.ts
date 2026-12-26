// Words with their own colour, size or font must survive the trip through Markdown, and never uncover private text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml, wordLookMarkdown } from "../src/lib/markdown.ts";
import { redactPrivate } from "../src/lib/privateText.ts";

const RED = wordLookMarkdown({ colour: "red", size: 1.6, font: "book" }, "hot wire");

test("styled words are written as a font tag and read back", () => {
  assert.equal(RED, '<font data-look="" color="red" data-size="1.6" data-font="book">hot wire</font>');
  const html = markdownToHtml(`Watch the ${RED} here`);
  assert.match(html, /<font data-look="" color="red" data-size="1.6" data-font="book" style="[^"]*font-size: 1.6em[^"]*">hot wire<\/font>/);
});

test("styled words work inside bold and inside a table", () => {
  assert.match(markdownToHtml(`**${RED}**`), /<strong><font [^>]*>hot wire<\/font><\/strong>/);
  assert.match(markdownToHtml(`| A | B |\n| --- | --- |\n| ${RED} | x |`), /<td[^>]*><p><font [^>]*>hot wire<\/font><\/p><\/td>/);
});

test("words with no look left are written plainly", () => {
  assert.equal(wordLookMarkdown({}, "plain"), "plain");
});

test("an unsafe font tag loses what is unsafe and keeps its words", () => {
  const html = markdownToHtml('<font data-look="" color="red;display:none" data-size="99" data-font="evil">x</font>');
  assert.doesNotMatch(html, /display|evil/);
  assert.match(html, /x/);
});

test("styled words inside private text stay hidden from AI", () => {
  assert.equal(redactPrivate(`a <span data-private="true">pin ${RED} 1234</span> b`), "a [private] b");
});
