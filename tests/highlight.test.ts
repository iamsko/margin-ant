// Highlighted text must stay readable in every theme, whatever colour is picked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_SWATCHES, highlightStyle, markerInk, readableInk } from "../src/lib/highlight.ts";

test("pale highlights get dark text", () => {
  for (const colour of ["#FEF08A", "#DCFCE7", "#DBEAFE", "#FCE7F3", "#FFEDD5", "#fff"]) {
    assert.equal(readableInk(colour), "#1d1c19", colour);
  }
});

test("strong highlights get light text", () => {
  for (const colour of ["#1e3a8a", "#7f1d1d", "#000000", "#36454f"]) {
    assert.equal(readableInk(colour), "#ffffff", colour);
  }
});

test("pasted colours written as rgb() are measured too", () => {
  assert.equal(readableInk("rgb(30, 58, 138)"), "#ffffff");
  assert.equal(readableInk("rgb(254, 240, 138)"), "#1d1c19");
});

test("a colour it cannot measure is treated as pale", () => {
  assert.equal(readableInk("tomato"), "#1d1c19");
});

test("there are nine soft colours, all pale, led by the yellow that ==text== means", () => {
  assert.equal(HIGHLIGHT_SWATCHES.length, 9);
  assert.equal(HIGHLIGHT_SWATCHES[0].color, DEFAULT_HIGHLIGHT);
  assert.equal(new Set(HIGHLIGHT_SWATCHES.map(s => s.color)).size, 9);
  for (const s of HIGHLIGHT_SWATCHES) assert.equal(readableInk(s.color), "#1d1c19", s.name);
});

test("the style carries only the colour, and white text for a strong colour", () => {
  assert.equal(highlightStyle("#FEF08A"), `--hl: ${markerInk("#FEF08A")}`);
  assert.equal(highlightStyle("#1e3a8a"), "--hl: #1e3a8a; --hl-ink-light: #ffffff");
});

test("a colour value cannot smuggle in other styles", () => {
  assert.equal(highlightStyle("red; position: fixed"), `--hl: ${markerInk(DEFAULT_HIGHLIGHT)}`);
});

test("the set colours are painted as real marker ink; any other colour is used as picked", () => {
  for (const s of HIGHLIGHT_SWATCHES) {
    const ink = markerInk(s.color);
    assert.match(ink, /^#[0-9a-f]{6}$/, s.name);
    assert.notEqual(ink.toLowerCase(), s.color.toLowerCase(), s.name);
    assert.equal(readableInk(ink), "#1d1c19", s.name);
  }
  assert.equal(markerInk("#fef08a"), markerInk("#FEF08A"));
  assert.equal(markerInk("#123456"), "#123456");
});
