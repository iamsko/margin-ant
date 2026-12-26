// How the whiteboard feels: writing at any zoom, wheel and touchpad, dragging, erasing and painting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseAlong, inkScale, scaledWidth, stepSize, tidyInk, zoomAt, type Item, type Stroke } from "../src/board/model.ts";
import { wheelReader } from "../src/board/wheel.ts";
import { marksOf } from "../src/board/marks.ts";
import { svgOf } from "../src/board/svg.ts";

const line = (over: Partial<Stroke> = {}): Stroke => ({ id: "a", t: "stroke", pen: "pen", color: "#5b86ee", size: 4, pts: [[0, 0, 1], [50, 0, 1], [100, 0, 1]], ...over });

test("a pen writes equally thick on the screen however far in or out the page is", () => {
  const at = (z: number) => scaledWidth(line({ k: inkScale(z) })) * z;
  assert.equal(inkScale(1), 1);
  assert.equal(inkScale(1.1), 1, "near 100% everything keeps one thickness");
  for (const z of [0.1, 0.3, 3, 6]) assert.ok(Math.abs(at(z) - at(1)) < 0.05, `at ${z}`);
});

test("strokes from older boards keep their thickness", () => {
  assert.equal(scaledWidth(line()), scaledWidth(line({ k: 1 })));
});

const wheel = (over: object) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, wheelDeltaY: 0, ctrlKey: false, metaKey: false, timeStamp: 0, ...over });

test("a mouse wheel zooms gently, a touchpad moves the page, and a pinch zooms", () => {
  const notch = wheelReader()(wheel({ deltaY: -100, wheelDeltaY: 120 }));
  assert.ok(notch.k === "zoom" && notch.smooth && notch.factor > 1.1 && notch.factor < 1.3);
  assert.deepEqual(wheelReader()(wheel({ deltaX: 3, deltaY: 8, wheelDeltaY: -10 })), { k: "pan", dx: 3, dy: 8 });
  const pinch = wheelReader()(wheel({ deltaY: -4, wheelDeltaY: 5, ctrlKey: true }));
  assert.ok(pinch.k === "zoom" && !pinch.smooth && pinch.factor > 1);
});

test("a fast touchpad swipe never turns into a zoom half way", () => {
  const read = wheelReader();
  assert.equal(read(wheel({ deltaY: 6, wheelDeltaY: -7, timeStamp: 0 })).k, "pan");
  assert.equal(read(wheel({ deltaY: 100, wheelDeltaY: -120, timeStamp: 16 })).k, "pan");
  assert.equal(read(wheel({ deltaY: 100, wheelDeltaY: -120, timeStamp: 900 })).k, "zoom", "a new turn is read afresh");
});

test("Ctrl with a mouse wheel does not leap", () => {
  const e = wheelReader()(wheel({ deltaY: -100, wheelDeltaY: 120, ctrlKey: true }));
  assert.ok(e.k === "zoom" && e.factor < 1.3);
});

test("points are rounded to what can be seen, finer for writing done zoomed in", () => {
  const raw: Stroke["pts"] = [[1.23456, 2.34567, 0.5], [3.45678, 4.56789, 0.5]];
  assert.deepEqual(tidyInk(line({ pts: raw })).pts[0], [1.23, 2.35, 0.5]);
  assert.deepEqual(tidyInk(line({ pts: raw, k: 0.2 })).pts[0], [1.235, 2.346, 0.5]);
});

test("a fast wipe of the eraser misses nothing between two places", () => {
  const items: Item[] = [0, 1, 2, 3].map(i => line({ id: `s${i}`, pts: [[i * 60, -20], [i * 60, 20]] }));
  assert.equal(eraseAlong(items, [-10, 0], [130, 0], 6).map(i => i.id).join(), "s3");
  assert.equal(eraseAlong(items, [500, 0], [600, 0], 6), items, "nothing hit, nothing changed");
});

test("text steps through its sizes, and keeps stepping past both ends of them", () => {
  assert.equal(stepSize(26, 1), 34);
  assert.equal(stepSize(26, -1), 20);
  assert.ok(stepSize(200, 1) > 200 && stepSize(6, -1) < 6 && stepSize(6, 1) > 6);
});

test("everything drawn as svg can be painted: same lines, colours and dashes", () => {
  const pencil = marksOf(svgOf(line({ pen: "pencil" })));
  assert.equal(pencil.length, 2);
  assert.ok(pencil[0].t === "path" && pencil[0].stroke === "#5b86ee" && pencil[0].strokeOpacity === 0.82 && pencil[0].fill === null);
  const high = marksOf(svgOf(line({ pen: "highlighter" })))[0];
  assert.ok(high.t === "path" && high.multiply);
  const shape = marksOf(svgOf({ id: "b", t: "shape", kind: "rect", color: "#f6b8bd", size: 5, x: 0, y: 0, w: 90, h: 60, paint: "tint", dash: "dashed" }))[0];
  assert.ok(shape.t === "path" && shape.fill === "#f6b8bd" && shape.fillOpacity === 0.11 && shape.dash.length === 2);
  const link = marksOf(svgOf({ id: "l", t: "link", color: "#1f2328", size: 2.5, a: { x: 0, y: 0 }, b: { x: 300, y: 0 }, route: "straight", bend: 0, head: "dot", tail: "none", dash: "solid", label: "a < b & c" }));
  assert.deepEqual(link.map(m => m.t), ["path", "circle", "text"]);
  assert.ok(link[2].t === "text" && link[2].text === "a < b & c" && Math.abs(link[2].x - 150) < 10);
});

test("zooming in and back out by the same steps returns to the same place", () => {
  const v = zoomAt(zoomAt({ x: 40, y: 20, z: 1 }, 300, 200, 1.2), 300, 200, 1 / 1.2);
  assert.ok(Math.abs(v.x - 40) < 1e-9 && Math.abs(v.z - 1) < 1e-9);
});
