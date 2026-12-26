// The highlight pens: what a note stores, colours that read, and strokes that look like wax.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml } from "../src/lib/markdown.ts";
import { HIGHLIGHT_SWATCHES } from "../src/lib/highlight.ts";
import { CAP, FIRST_CHOICE, penInk, penOf, penStyle, PENS, readChoice, strokeAlpha } from "../src/lib/pens.ts";

test("a crayon stroke survives the trip through Markdown; a plain highlight is written as before", () => {
  const html = markdownToHtml('Go <mark data-color="#FECACA" data-pen="cross">not **this** way</mark> but ==this==');
  assert.match(html, /<mark data-color="#FECACA" data-pen="cross" style="--hl: #d92e20">not <strong>this<\/strong> way<\/mark>/);
  assert.match(html, /<mark data-color="#FEF08A" style="[^"]*">this<\/mark>/);
});

test("an unknown pen or an unsafe colour becomes a plain highlight", () => {
  assert.equal(penOf("chainsaw"), "marker");
  const html = markdownToHtml('<mark data-color="red;display:none" data-pen="crayon">x</mark>');
  assert.doesNotMatch(html, /data-pen|style="[^"]*display/);
});

test("words on a solid stroke read in every colour", () => {
  const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const s of HIGHLIGHT_SWATCHES) {
    const [, ink, text] = /--hl: (#\w+); --hl-text: (#\w+)/.exec(penStyle("crayon", s.color))!;
    const [a, b] = [light(ink), light(text)].sort((x, y) => x - y);
    assert.ok((b + 0.05) / (a + 0.05) >= 3.8, `${s.name} ${ink} ${text} ${(b + 0.05) / (a + 0.05)}`);
  }
  assert.equal(penInk("crayon", "#123456"), "#123456");
});

test("each pen remembers its own colour, and a damaged memory starts fresh", () => {
  assert.deepEqual(readChoice(null), FIRST_CHOICE);
  assert.deepEqual(readChoice("{oops"), FIRST_CHOICE);
  const kept = readChoice(JSON.stringify({ pen: "line", colours: { line: "#BFDBFE", cross: "url(x)" } }));
  assert.equal(kept.pen, "line");
  assert.equal(kept.colours.line, "#BFDBFE");
  assert.equal(kept.colours.cross, FIRST_CHOICE.colours.cross);
});

test("a stroke is solid inside, crumbly at the edge and empty outside, and always the same", () => {
  const w = 600, h = 72;
  for (const { id } of PENS) {
    if (id === "marker") continue;
    const a = strokeAlpha(id, w, h);
    assert.deepEqual(a, strokeAlpha(id, w, h));
    const row = (y: number) => { let n = 0; for (let x = 60; x < w - 60; x++) if (a[y * w + x] > 128) n++; return n / (w - 120); };
    const middle = Math.round({ crayon: 0.5, cross: 0.52, line: 0.9 }[id] * h);
    assert.ok(row(middle) > 0.96, `${id}: solid (${row(middle)})`);
    if (id !== "crayon") assert.ok(row(8) < 0.01, `${id}: clear above`);
    const partly = Array.from({ length: h }, (_, y) => row(y)).filter((n) => n > 0.1 && n < 0.9).length;
    assert.ok(partly >= 2, `${id}: a rough edge (${partly})`);
  }
});

test("the ends are as tall as the body where they meet it, and round off without horns", () => {
  const w = 900, h = 72;
  for (const pen of ["crayon", "cross", "line"] as const) {
    const a = strokeAlpha(pen, w, h);
    const tall = (x: number) => { let n = 0; for (let dx = 0; dx < 5; dx++) for (let y = 0; y < h; y++) if (a[y * w + x + dx] > 128) n++; return n / 5; };
    const body = tall(300);
    const around = (x: number) => [0, 5, 10, 15, 20, 25].reduce((sum, d) => sum + tall(x + d), 0) / 6;
    for (const at of [CAP, w - CAP - 30]) assert.ok(Math.abs(around(at) - around(300)) < Math.max(2, body * 0.08), `${pen}: ${around(at)} beside ${around(300)}`);
    for (const x of [0, 4, 9]) assert.ok(tall(x) <= body * 1.05, `${pen}: no horn at ${x}`);
    assert.ok(tall(0) < body * 0.8, `${pen}: the tip is rounded`);
  }
});
