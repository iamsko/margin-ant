// A note's title can be coloured and made bold, italic or underlined.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAIN_TITLE, parseTitleStyle, serializeTitleStyle, TITLE_COLOURS } from "../src/lib/titleStyle.ts";

test("a title with no saved style is plain", () => {
  for (const raw of ["", null, undefined, "not json", "[1]", "null"]) assert.deepEqual(parseTitleStyle(raw), PLAIN_TITLE, String(raw));
});

test("a saved style comes back as it was", () => {
  const style = { colour: "blue", bold: true, italic: false, underline: true } as const;
  assert.deepEqual(parseTitleStyle(serializeTitleStyle(style)), style);
});

test("a plain title saves nothing", () => {
  assert.equal(serializeTitleStyle(PLAIN_TITLE), "");
});

test("only colours the app knows are used", () => {
  assert.equal(parseTitleStyle('{"colour":"url(x)","bold":"yes"}').colour, "");
  assert.equal(parseTitleStyle('{"colour":"url(x)","bold":"yes"}').bold, false);
  assert.ok(TITLE_COLOURS.length >= 5);
});
