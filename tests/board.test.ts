// The whiteboard's geometry, saving format and picture drawing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardStoreName, boundsOf, fitView, moveItem, nextBoardTitle, parseBoard, parseIndex, thin, toWorld, topItemAt, touches, zoomAt, MAX_Z, MIN_Z, type Item, type Stroke } from "../src/board/model.ts";
import { boardSvg, mixHex, svgOf, wrapLines } from "../src/board/svg.ts";

const line: Stroke = { id: "a", t: "stroke", pen: "pencil", color: "#5b86ee", size: 6, pts: [[0, 0], [100, 0]] };
const box: Item = { id: "b", t: "shape", kind: "rect", color: "#f6b8bd", size: 5, x: 200, y: 200, w: 200, h: 120 };
const note: Item = { id: "c", t: "sticky", color: "#f4dfb6", x: 500, y: 0, w: 220, h: 170, text: "Call the shop" };

test("zooming keeps the point under the pointer still", () => {
  const v = { x: 40, y: 20, z: 1 };
  const before = toWorld(v, 300, 200);
  const next = zoomAt(v, 300, 200, 2);
  const after = toWorld(next, 300, 200);
  assert.ok(Math.abs(before[0] - after[0]) < 1e-9 && Math.abs(before[1] - after[1]) < 1e-9);
});

test("zoom never leaves its limits", () => {
  assert.equal(zoomAt({ x: 0, y: 0, z: MAX_Z }, 0, 0, 10).z, MAX_Z);
  assert.equal(zoomAt({ x: 0, y: 0, z: MIN_Z }, 0, 0, 0.01).z, MIN_Z);
});

test("a stroke is touched near its line, not far from it", () => {
  assert.equal(touches(line, 50, 2, 4), true);
  assert.equal(touches(line, 50, 40, 4), false);
});

test("a shape is picked by its outline, and empty inside is left alone", () => {
  assert.equal(touches(box, 200, 260, 4), true);
  assert.equal(touches(box, 300, 260, 4), false);
});

test("the top item wins where items overlap, and nothing is found in empty space", () => {
  const under: Stroke = { ...line, id: "u" };
  assert.equal(topItemAt([under, line], 50, 0, 4)?.id, "a");
  assert.equal(topItemAt([line, box, note], 1000, 1000, 4), null);
  assert.equal(topItemAt([line, box, note], 560, 80, 4)?.id, "c");
});

test("moving an item moves a stroke's points or a box's corner", () => {
  assert.deepEqual((moveItem(line, 5, 7) as Stroke).pts, [[5, 7], [105, 7]]);
  const m = moveItem(box, -10, 10) as typeof box & { x: number; y: number };
  assert.deepEqual([m.x, m.y], [190, 210]);
});

test("fit shows every item inside the window, and an empty board sits at the centre", () => {
  const v = fitView([line, box, note], 1200, 800);
  for (const it of [line, box, note]) {
    const b = boundsOf(it);
    assert.ok(b.x * v.z + v.x >= 0 && (b.x + b.w) * v.z + v.x <= 1200 && b.y * v.z + v.y >= 0 && (b.y + b.h) * v.z + v.y <= 800);
  }
  assert.deepEqual(fitView([], 1000, 600), { x: 500, y: 300, z: 1 });
});

test("thinning keeps both ends of a stroke", () => {
  const pts: [number, number][] = Array.from({ length: 50 }, (_, i) => [i * 0.1, 0]);
  const out = thin(pts, 1);
  assert.deepEqual(out[0], pts[0]);
  assert.deepEqual(out[out.length - 1], pts[pts.length - 1]);
  assert.ok(out.length < pts.length);
});

test("a saved board reads back; damaged parts are dropped and damaged files give nothing", () => {
  const text = JSON.stringify({ id: "x1", title: "Engine", items: [line, { junk: true }, { id: "e", t: "stroke", pts: [] }, box], view: { x: 3, y: 4, z: 999 }, updated: 5 });
  const b = parseBoard(text)!;
  assert.equal(b.items.length, 2);
  assert.equal(b.view.z, MAX_Z);
  assert.equal(parseBoard("{oops"), null);
  assert.equal(parseBoard(""), null);
  assert.deepEqual(parseIndex("nonsense"), []);
  assert.equal(parseIndex(JSON.stringify([{ id: "a", title: "T", updated: 1 }, null]))[0].title, "T");
});

test("a board file name only uses the letters a store allows", () => {
  assert.match(boardStoreName("Ab_3-x!"), /^[a-z0-9-]+$/);
  assert.ok(boardStoreName("ABC").length <= 64);
});

test("pictures: colours mix, text wraps, and items draw as svg", () => {
  assert.equal(mixHex("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mixHex("red", "#ffffff", 0.5), "red");
  assert.ok(wrapLines("a long line of words that must wrap somewhere", 100, 16).length > 1);
  assert.match(svgOf(line), /<path/);
  assert.match(svgOf(box), /<path d="M[^"]*A[^"]*Z"/);
  assert.equal(svgOf(note), "");
  assert.match(svgOf(note, true), /Call the shop/);
  assert.equal(boardSvg([], "#fff"), null);
  assert.match(boardSvg([line, box, note], "#fff")!.svg, /^<svg/);
});

test("the star pen and the brush both draw", () => {
  const stars: Stroke = { ...line, pen: "stars", pts: [[0, 0], [60, 0], [120, 0]] };
  const brush: Stroke = { ...line, pen: "brush", pts: [[0, 0], [30, 10], [60, 0]] };
  assert.ok((svgOf(stars).match(/<path/g) ?? []).length >= 2);
  assert.match(svgOf(brush), /Z/);
});

test("a skill tree puts each skill below what it needs, with an arrow for every need", async () => {
  const { layoutTree } = await import("../src/board/treeLayout.ts");
  const items = layoutTree([
    { id: "a", label: "Safety" }, { id: "b", label: "Meter use", needs: ["a"] },
    { id: "c", label: "Wiring", needs: ["a"] }, { id: "d", label: "Diagnosis", needs: ["b", "c"] },
  ]);
  const notes = items.filter(i => i.t === "sticky") as Extract<Item, { t: "sticky" }>[];
  const y = (t: string) => notes.find(n => n.text === t)!.y;
  assert.ok(y("Safety") < y("Meter use") && y("Meter use") === y("Wiring") && y("Wiring") < y("Diagnosis"));
  const links = items.filter(i => i.t === "link") as Extract<Item, { t: "link" }>[];
  assert.equal(links.length, 4);
  // Every arrow is tied to two of the notes, so it follows them.
  const ids = new Set(notes.map(n => n.id));
  assert.ok(links.every(l => l.a.id && l.b.id && ids.has(l.a.id) && ids.has(l.b.id)));
});

test("a skill tree with a loop or a missing need still lays out", async () => {
  const { layoutTree } = await import("../src/board/treeLayout.ts");
  const items = layoutTree([{ id: "a", label: "A", needs: ["b"] }, { id: "b", label: "B", needs: ["a"] }, { id: "c", label: "C", needs: ["zzz"] }]);
  assert.equal(items.filter(i => i.t === "sticky").length, 3);
});

test("the pen draws a closed outline that follows pressure, and one dot is a circle", async () => {
  const { inkOutline } = await import("../src/board/model.ts");
  const line = inkOutline([[0, 0, 1], [20, 5, 1], [40, 0, 0.5], [60, 5, 0.5]], 8);
  assert.match(line, /^M.*Z$/);
  assert.ok(!line.includes("NaN"));
  assert.match(inkOutline([[10, 10, 1]], 8), /a/);
});

test("a skill tree from the helper becomes a skill: the first need is the parent, more needs become lines", async () => {
  const { skillFromAi } = await import("../src/mods/skillsModel.ts");
  let n = 0;
  const sk = skillFromAi("Auto electrics", [
    { id: "a", label: "Safety" }, { id: "b", label: "Meter", needs: ["a"] }, { id: "c", label: "Wiring", needs: ["a"] }, { id: "d", label: "Diagnosis", needs: ["b", "c"] },
  ], () => `id${++n}`);
  assert.equal(sk.name, "Auto electrics");
  assert.equal(sk.steps.length, 4);
  const byTitle = (t: string) => sk.steps.find(s => s.title === t)!;
  assert.equal(byTitle("Safety").parent, null);
  assert.equal(byTitle("Diagnosis").parent, byTitle("Meter").id);
  assert.deepEqual(sk.links, [[byTitle("Wiring").id, byTitle("Diagnosis").id]]);
  assert.ok(sk.steps.every(s => Number.isFinite(s.x) && Number.isFinite(s.y)));
});

test("ink text varies from letter to letter, stays small enough to read, and is the same every time", async () => {
  const { inkJitter } = await import("../src/board/model.ts");
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const j = inkJitter("note1", i);
    assert.ok(Math.abs(j.rot) <= 3 && Math.abs(j.dy) <= 0.06 && j.sc >= 0.95 && j.sc <= 1.05);
    seen.add(j.rot.toFixed(2));
  }
  assert.ok(seen.size > 25);
  assert.deepEqual(inkJitter("note1", 7), inkJitter("note1", 7));
  assert.notDeepEqual(inkJitter("note1", 7), inkJitter("note2", 7));
});

test("ink text exports letter by letter, other fonts as a plain line", async () => {
  const { svgOf } = await import("../src/board/svg.ts");
  const base = { id: "t1", t: "text" as const, color: "#1f2328", x: 0, y: 0, w: 300, text: "Hello there", size: 28 };
  assert.match(svgOf({ ...base, font: "ink" }, true), /rotate="[-\d. ]+" dy=/);
  assert.doesNotMatch(svgOf({ ...base, font: "sans" }, true), /rotate=/);
});

const card = (id: string, x: number, y: number): Extract<Item, { t: "sticky" }> => ({ id, t: "sticky", color: "#f4dfb6", x, y, w: 200, h: 100, text: id });
const arrow = (a: object, b: object, over: object = {}): Extract<Item, { t: "link" }> => ({ id: "l", t: "link", color: "#1f2328", size: 2.5, a: { x: 0, y: 0, ...a }, b: { x: 0, y: 0, ...b }, route: "straight", bend: 0, head: "arrow", tail: "none", dash: "solid", ...over }) as Extract<Item, { t: "link" }>;

test("an arrow tied to two notes leaves from their edges and follows them when they move", async () => {
  const { linkGeometry } = await import("../src/board/model.ts");
  const items: Item[] = [card("a", 0, 0), card("b", 500, 0)];
  const l = arrow({ id: "a" }, { id: "b" });
  const g = linkGeometry(l, items);
  assert.ok(g.p0[0] > 200 && g.p0[0] < 215, "starts just outside the right edge of the first note");
  assert.ok(g.p1[0] < 500 && g.p1[0] > 485, "ends just outside the left edge of the second");
  const moved = linkGeometry(l, [card("a", 0, 0), card("b", 500, 400)]);
  assert.ok(moved.p1[1] > g.p1[1], "the end follows the second note downward");
});

test("a right-angled arrow leaves from the middle of facing sides", async () => {
  const { linkGeometry } = await import("../src/board/model.ts");
  const g = linkGeometry(arrow({ id: "a" }, { id: "b" }, { route: "elbow" }), [card("a", 0, 0), card("b", 500, 300)]);
  assert.ok(g.pts.length >= 3 && !g.path.includes("NaN"));
  assert.ok(Math.abs(g.p0[1] - 50) < 0.01 && Math.abs(g.p1[1] - 350) < 0.01);
});

test("taking a note away leaves the arrow where it was, free", async () => {
  const { removeItems, linkGeometry } = await import("../src/board/model.ts");
  const items: Item[] = [card("a", 0, 0), card("b", 500, 0), arrow({ id: "a" }, { id: "b" })];
  const before = linkGeometry(items[2] as never, items);
  const after = removeItems(items, new Set(["b"]));
  const l = after.find(i => i.t === "link") as Extract<Item, { t: "link" }>;
  assert.equal(after.length, 2);
  assert.equal(l.b.id, undefined);
  assert.deepEqual([Math.round(l.b.x), Math.round(l.b.y)], [Math.round(before.p1[0]), Math.round(before.p1[1])]);
  assert.equal(l.a.id, "a");
});

test("an arrow is picked on its line, a head is drawn for each kind, and bends change the curve", async () => {
  const { topItemAt, headShape, linkGeometry } = await import("../src/board/model.ts");
  const l = arrow({ x: 0, y: 0 }, { x: 300, y: 0 });
  assert.equal(topItemAt([l], 150, 3, 4)?.id, "l");
  assert.equal(topItemAt([l], 150, 60, 4), null);
  assert.match(headShape("arrow", [10, 0], [1, 0], 2.5, "#000"), /<path/);
  assert.match(headShape("dot", [10, 0], [1, 0], 2.5, "#000"), /<circle/);
  assert.equal(headShape("none", [10, 0], [1, 0], 2.5, "#000"), "");
  const straight = linkGeometry(arrow({ x: 0, y: 0 }, { x: 300, y: 0 }, { route: "curve", bend: 0 }), []);
  const bent = linkGeometry(arrow({ x: 0, y: 0 }, { x: 300, y: 0 }, { route: "curve", bend: 1 }), []);
  assert.ok(Math.abs(straight.mid[1]) < 0.01 && Math.abs(bent.mid[1]) > 20);
});

test("a solid head shortens the line, dashes and labels are drawn, and boards keep their arrows", async () => {
  const { svgOf } = await import("../src/board/svg.ts");
  const withHead = svgOf(arrow({ x: 0, y: 0 }, { x: 300, y: 0 }, { dash: "dashed", label: "needs" }), true);
  assert.match(withHead, /stroke-dasharray/);
  assert.match(withHead, />needs</);
  assert.doesNotMatch(svgOf(arrow({ x: 0, y: 0 }, { x: 300, y: 0 }, { head: "none" }), true), /Z"/);
  const kept = parseBoard(JSON.stringify({ id: "x", title: "T", items: [arrow({ x: 1, y: 2 }, { x: 3, y: 4 }), { id: "bad", t: "link" }], view: {} }));
  assert.equal(kept?.items.length, 1);
});

test("a new board gets the first free number, never a name already in use", () => {
  const meta = (title: string) => ({ id: title, title, updated: 0 });
  assert.equal(nextBoardTitle([]), "Board 1");
  assert.equal(nextBoardTitle([meta("Car parts"), meta("Board 1")]), "Board 3");
  assert.equal(nextBoardTitle([meta("Board 1"), meta("Board 3")]), "Board 4");
  assert.equal(nextBoardTitle([meta("board 2 ")]), "Board 3");
});
