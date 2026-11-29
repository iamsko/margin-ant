// Highlighted text must stay readable in every theme, whatever colour is picked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { highlightStyle, readableInk } from "../src/lib/highlight.ts";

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

test("the style names the background and a text colour, never 'inherit'", () => {
  assert.equal(highlightStyle("#FEF08A"), "background-color: #FEF08A; color: #1d1c19");
});

test("a colour value cannot smuggle in other styles", () => {
  assert.equal(highlightStyle("red; position: fixed"), "background-color: #FEF08A; color: #1d1c19");
});
