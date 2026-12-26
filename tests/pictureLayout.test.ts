import { test } from "node:test";
import assert from "node:assert/strict";
import { arrange, fitToPane, resizeBox, resizeTurned, snapMove, textSpacers, turnTo, MIN_PICTURE, PICTURE_GAP, type Placed } from "../src/lib/pictureLayout.ts";
import { htmlToMarkdown, markdownToHtml } from "../src/lib/markdown.ts";

const start = { x: 100, y: 50, w: 200, h: 100 };

test("a corner keeps the picture's shape and the opposite corner still", () => {
  assert.deepEqual(resizeBox(start, "se", 100, 0), { x: 100, y: 50, w: 300, h: 150 });
  assert.deepEqual(resizeBox(start, "nw", -100, 0), { x: 0, y: 0, w: 300, h: 150 });
});

test("a side changes one direction only", () => {
  assert.deepEqual(resizeBox(start, "e", 60, 40), { x: 100, y: 50, w: 260, h: 100 });
  assert.deepEqual(resizeBox(start, "n", 60, 20), { x: 100, y: 70, w: 200, h: 80 });
});

test("a picture never shrinks to nothing or passes its limit", () => {
  const small = resizeBox(start, "se", -900, -900);
  assert.equal(small.h, MIN_PICTURE);
  assert.equal(small.w, MIN_PICTURE * 2);
  assert.equal(resizeBox(start, "w", 900, 0).w, MIN_PICTURE);
  assert.equal(resizeBox(start, "se", 900, 0, 400).w, 400);
});

test("a dragged picture lines up with the column and other pictures when close", () => {
  const near = snapMove({ x: 4, y: 203, w: 100, h: 50 }, 800, [{ x: 300, y: 200, w: 100, h: 90 }]);
  assert.deepEqual(near, { x: 0, y: 200, guideX: 0, guideY: 200 });
  const far = snapMove({ x: 40, y: 500, w: 100, h: 50 }, 800, []);
  assert.deepEqual(far, { x: 40, y: 500, guideX: null, guideY: null });
});

const pic = (id: number, x: number, y: number, w: number, h: number, anchor = 0): Placed => ({ id, x, y, w, h, anchor });

test("text goes to the open side of a picture, and starts beside it only where the picture is", () => {
  const [left] = textSpacers([pic(1, 0, 40, 300, 100)], 800);
  assert.equal(left.side, "left");
  assert.equal(left.width, 316);
  assert.match(left.shape, /316px 32px/);
  assert.equal(textSpacers([pic(1, 500, 40, 300, 100)], 800)[0].side, "right");
});

test("text skips the row when a picture leaves no useful room", () => {
  assert.equal(textSpacers([pic(1, 10, 0, 700, 100)], 800)[0].width, 800);
});

test("pictures side by side share one float instead of pushing each other down", () => {
  const spacers = textSpacers([pic(1, 0, 0, 380, 100), pic(2, 400, 0, 400, 100)], 800);
  assert.equal(spacers.length, 1);
  assert.equal(spacers[0].width, 800);
});

test("pictures far apart and pictures outside the column do not affect each other's text", () => {
  assert.equal(textSpacers([pic(1, 0, 0, 100, 100), pic(2, 0, 900, 100, 100, 900)], 800).length, 2);
  assert.equal(textSpacers([pic(1, 820, 0, 100, 100)], 800).length, 0);
});

test("a picture stays inside a narrow pane", () => {
  assert.deepEqual(fitToPane(700, 200, 400, 20, 50), { x: 250, w: 200 });
  assert.deepEqual(fitToPane(0, 900, 400), { x: 0, w: 400 });
});

test("a loose picture's place survives Markdown", () => {
  const html = markdownToHtml('![a](folio-media://x.png) <!-- folio-img:{"width":300,"height":120,"align":"free","offsetX":-12,"offsetY":40,"z":3,"over":true} -->');
  for (const part of ['data-align="free"', 'data-offset-x="-12"', 'data-offset-y="40"', 'data-z="3"', 'data-over="true"', 'data-height="120"']) assert.ok(html.includes(part), part);
});

test("a turned picture keeps its far corner still while it is resized", () => {
  const corner = (b: { x: number; y: number; w: number; h: number }, sx: number, sy: number, deg: number) => {
    const a = deg * Math.PI / 180, x = sx * b.w / 2, y = sy * b.h / 2;
    return [b.x + b.w / 2 + x * Math.cos(a) - y * Math.sin(a), b.y + b.h / 2 + x * Math.sin(a) + y * Math.cos(a)].map(n => Math.round(n * 1000) / 1000);
  };
  for (const deg of [30, 90, -135]) {
    const after = resizeTurned(start, "se", 70, 45, deg);
    assert.notEqual(after.w, start.w);
    assert.deepEqual(corner(after, -1, -1, deg), corner(start, -1, -1, deg));
  }
  assert.deepEqual(resizeTurned(start, "se", 100, 0, 0), resizeBox(start, "se", 100, 0));
});

test("turning stops easily at a quarter and in steps of 15 when asked", () => {
  assert.equal(turnTo(88), 90);
  assert.equal(turnTo(84), 84);
  assert.equal(turnTo(-2), 0);
  assert.equal(turnTo(37, true), 30);
  assert.equal(turnTo(200), -160);
});

test("side by side gives one height, even gaps and the order they were in", () => {
  const boxes = [{ x: 300, y: 40, w: 200, h: 100 }, { x: 0, y: 0, w: 100, h: 200 }];
  const [second, first] = arrange(boxes, "row");
  assert.equal(100 * second.scale, 150);
  assert.equal(200 * first.scale, 150);
  const firstRight = first.cx + 75 / 2, secondLeft = second.cx - 300 / 2;
  assert.equal(secondLeft - firstRight, PICTURE_GAP);
  assert.equal(first.cy, second.cy);
});

test("a row that is too wide shrinks to fit, and a stack shares one width", () => {
  const boxes = [{ x: 500, y: 0, w: 400, h: 200 }, { x: 900, y: 0, w: 400, h: 200 }];
  const row = arrange(boxes, "row", 612);
  assert.equal(row[0].scale, 0.75);
  assert.equal(row[1].cx + 150, 612);
  const stack = arrange([{ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 300, w: 300, h: 100 }], "column");
  assert.equal(100 * stack[0].scale, 300 * stack[1].scale);
});

test("a picture's turn survives Markdown both ways", () => {
  const md = '![a](folio-media://x.png) <!-- folio-img:{"width":300,"align":"free","offsetX":5,"rotate":-12} -->';
  const html = markdownToHtml(md);
  assert.ok(html.includes('data-rotate="-12"'));
  if (typeof DOMParser !== "undefined") assert.match(htmlToMarkdown(html), /"rotate":-12/);
});
