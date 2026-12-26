// The text look: how notes' text is coloured, sized and set, for every note at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contrast, effectivePart, fontCss, lookCss, LOOKS, PLAIN_LOOK, parseLook, readableOn, setPart, shades, wordStyle } from "../src/lib/textLook.ts";

test("an untouched look writes no styles, so notes stay as they were", () => {
  assert.equal(lookCss(PLAIN_LOOK), "");
  assert.equal(lookCss(parseLook(null)), "");
});

test("a damaged or unsafe saved look never reaches the page", () => {
  assert.deepEqual(parseLook("{nope"), PLAIN_LOOK);
  const look = parseLook(JSON.stringify({ parts: { text: { colour: "red;} body{display:none", font: "evil", size: 900, weight: "x" }, nope: { size: 2 } }, line: 99 }));
  assert.equal(look.parts.text?.colour, undefined);
  assert.equal(look.parts.text?.font, undefined);
  assert.equal(look.parts.text?.size, 40);
  assert.equal("nope" in look.parts, false);
  assert.equal(look.line, 2.6);
});

test("changing the text colour recolours headings, unless a heading has its own", () => {
  let look = setPart(PLAIN_LOOK, "text", { colour: "blue" });
  assert.match(lookCss(look), /h2 \{[^}]*color: var\(--tl-text\)/);
  look = setPart(look, "h2", { colour: "red" });
  assert.match(lookCss(look), /h2 \{[^}]*color: var\(--tl-h2\)/);
  assert.match(lookCss(look), /h1 \{[^}]*color: var\(--tl-text\)/);
});

test("changing the text font changes headings, unless a heading has its own", () => {
  let look = setPart(PLAIN_LOOK, "text", { font: "georgia" });
  assert.equal(effectivePart(look, "h1").font, "georgia");
  look = setPart(look, "h1", { font: "poster" });
  assert.equal(effectivePart(look, "h1").font, "poster");
  assert.equal(effectivePart(PLAIN_LOOK, "h1").font, "book");
});

test("clearing the last choice of a part leaves the plain look", () => {
  const look = setPart(setPart(PLAIN_LOOK, "bold", { colour: "red" }), "bold", { colour: undefined });
  assert.deepEqual(look, PLAIN_LOOK);
});

test("a picked colour keeps its own shade where it reads well, and shifts where it would vanish", () => {
  assert.equal(readableOn("#ff5555", "#101012"), "#ff5555");
  const yellow = shades("#ffee00");
  assert.equal(yellow.dark, "#ffee00");
  assert.ok(contrast(yellow.light, "#e2dbce") >= 3);
  assert.ok(contrast(shades("#000000").dark, "#231e29") >= 3);
});

test("every ready-made look survives being saved and read again", () => {
  for (const { id, look } of LOOKS) assert.deepEqual(parseLook(JSON.stringify(look)), look, id);
});

test("the Poster font falls back to the one that ships with the app, and is never thickened or squeezed", () => {
  const shipped = readFileSync(new URL("../public/fonts/anton/anton.css", import.meta.url), "utf8").match(/font-family: '([^']+)'/)![1];
  assert.ok(fontCss("poster")!.startsWith(`Impact, "${shipped}"`), fontCss("poster"));
  const heading = lookCss(setPart(PLAIN_LOOK, "h3", { font: "poster" })).match(/h3 \{([^}]*)\}/)![1];
  assert.match(heading, /font-synthesis-weight: none/);
  assert.match(heading, /letter-spacing: 0\.02em/);
  assert.match(wordStyle({ font: "poster" }), /font-synthesis-weight: none/);
  // Letter spacing the person chose still wins.
  assert.match(lookCss({ parts: { text: { font: "poster" } }, letters: 0.1 }), /ProseMirror \{[^}]*letter-spacing: 0\.1em/);
});

test("the Poster look keeps small headings readable, also where the older one was saved", () => {
  const poster = LOOKS.find((l) => l.id === "poster")!.look;
  assert.equal(effectivePart(poster, "h3").font, "clean");
  const older = { parts: { h1: { font: "poster", size: 2.7 }, h2: { font: "poster", size: 1.9 }, h3: { font: "poster", size: 1.35 }, bold: { weight: 800 } } };
  assert.deepEqual(parseLook(JSON.stringify(older)), poster);
  const own = { parts: { ...older.parts, h3: { font: "poster", size: 1.5 } } };
  assert.deepEqual(parseLook(JSON.stringify(own)), own);
});

test("highlights on handwritten text do not run into the next line", () => {
  assert.match(lookCss({ parts: { text: { font: "hand" } } }), /ProseMirror mark \{ padding-block: 0 \}/);
  assert.doesNotMatch(lookCss({ parts: { text: { font: "book" } } }), /ProseMirror mark/);
});
