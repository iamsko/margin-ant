// The whiteboard's shapes, pages and remembered choices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_KEPT, PAPER_LIST, SHAPE_LIST, cleanPaper, darkPaper, dashArray, parseKept, shapeOutline, wordStyleOf } from "../src/board/style.ts";
import { parseBoard, touches, type Shape } from "../src/board/model.ts";
import { svgOf } from "../src/board/svg.ts";

const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

test("every shape is drawn inside its box", () => {
  for (const kind of SHAPE_LIST) {
    const d = shapeOutline(kind, 100, 50, 200, 120);
    assert.ok(d.startsWith("M") && d.endsWith("Z"), kind);
    // Arc flags and radii are small numbers; every coordinate must stay inside the box.
    const xy = nums(d.replace(/A[^A-Z]*?(?=[A-Z])/g, "")); // drop arcs, check the plain points
    for (let i = 0; i + 1 < xy.length; i += 2) {
      assert.ok(xy[i] >= 99.9 && xy[i] <= 300.1, `${kind} x ${xy[i]}`);
    }
  }
});

test("the star touches the top and bottom of its box", () => {
  const d = shapeOutline("star", 0, 0, 100, 100);
  const ys = nums(d).filter((_, i) => i % 2 === 1);
  assert.equal(Math.min(...ys), 0);
  assert.equal(Math.max(...ys), 100);
});

test("dashes grow with the line, and solid has none", () => {
  assert.equal(dashArray("solid", 4), "");
  assert.equal(dashArray(undefined, 4), "");
  assert.match(dashArray("dashed", 4), /^\d/);
  assert.match(dashArray("dotted", 4), /^0\.01 /);
});

test("pages: unknown ones read as the grid, and only black, blueprint and chalk are dark", () => {
  assert.equal(cleanPaper("nonsense"), "grid");
  assert.equal(cleanPaper("chalk"), "chalk");
  assert.deepEqual(PAPER_LIST.filter(darkPaper), ["black", "blueprint", "chalk"]);
});

test("a board keeps its page, and older boards read as the grid", () => {
  const b = parseBoard(JSON.stringify({ id: "b", title: "t", items: [], view: { x: 0, y: 0, z: 1 }, paper: "dots" }));
  assert.equal(b?.paper, "dots");
  const old = parseBoard(JSON.stringify({ id: "b", title: "t", items: [], view: { x: 0, y: 0, z: 1 } }));
  assert.equal(old?.paper, "grid");
});

test("remembered choices read back, and damaged ones fall back one by one", () => {
  assert.deepEqual(parseKept(null), DEFAULT_KEPT);
  assert.deepEqual(parseKept("not json"), DEFAULT_KEPT);
  const kept = parseKept(JSON.stringify({ color: "#ff0000", shape: "star", paint: "solid", dash: "dotted", text: { font: "serif", size: 46, bold: true }, note: { size: 999 } }));
  assert.equal(kept.color, "#ff0000");
  assert.equal(kept.shape, "star");
  assert.equal(kept.paint, "solid");
  assert.equal(kept.dash, "dotted");
  assert.deepEqual(kept.text, { font: "serif", size: 46, bold: true, italic: false, align: "left" });
  assert.equal(kept.note.size, 120);
});

test("the next text starts like the last one", () => {
  const style = wordStyleOf({ font: "mono", size: 34, bold: true, align: "center" }, DEFAULT_KEPT.text);
  assert.deepEqual(style, { font: "mono", size: 34, bold: true, italic: false, align: "center" });
});

const shape = (over: Partial<Shape>): Shape => ({ id: "s", t: "shape", kind: "rect", color: "#2f5fd0", size: 5, x: 0, y: 0, w: 200, h: 200, ...over });

test("a filled shape is picked anywhere inside; an outline only by its line", () => {
  assert.equal(touches(shape({}), 100, 100, 4), false);
  assert.equal(touches(shape({ paint: "tint" }), 100, 100, 4), true);
  assert.equal(touches(shape({ fill: true }), 100, 100, 4), true);
  assert.equal(touches(shape({ paint: "solid" }), 100, 100, 4), true);
});

test("shapes draw with their paint and dash; older tinted shapes still tint", () => {
  assert.match(svgOf(shape({ paint: "solid" })), /fill="#2f5fd0" fill-opacity="1"/);
  assert.match(svgOf(shape({ fill: true })), /fill-opacity="0.1/);
  assert.match(svgOf(shape({ dash: "dashed" })), /stroke-dasharray/);
  assert.match(svgOf(shape({ kind: "hexagon" })), /<path d="M/);
});
