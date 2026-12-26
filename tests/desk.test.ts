// Windows inside the app: presets, dragging, resizing, snapping and reading a saved desk.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_DESK, FULL, MAIN, MAX_WINDOWS, MIN_HEIGHT, MIN_WIDTH, PRESETS,
  activate, activeId, addWindow, applyPreset, closeWindow, displayDesk, dividers, dragRect,
  floatWindow, freeLayout, maximize, parseDesk, raise, resizeDivider, setRect, snapAt, snapWindow, swap,
} from "../src/windows/desk.ts";

test("a preset adds the windows it needs and tiles the app and them side by side", () => {
  const d = applyPreset(EMPTY_DESK, 3);
  assert.equal(d.wins.length, 2);
  assert.deepEqual(d.main, { x: 0, y: 0, w: 1 / 3, h: 1 });
  assert.deepEqual(d.wins[1].rect, { x: 2 / 3, y: 0, w: 1 / 3, h: 1 });
  const g = applyPreset(d, 4);
  assert.equal(g.wins.length, 3);
  assert.deepEqual(g.wins[2].rect, { x: .5, y: .5, w: .5, h: .5 });
});

test("free puts the app back to full size and leaves the windows where they are", () => {
  const d = freeLayout(applyPreset(EMPTY_DESK, 2));
  assert.deepEqual(d.main, FULL);
  assert.deepEqual(d.wins[0].rect, { x: .5, y: 0, w: .5, h: 1 });
});

test("dragging moves a window but keeps it inside the app", () => {
  const r = dragRect({ x: .5, y: .5, w: .4, h: .4 }, "move", .5, .5);
  assert.deepEqual(r, { x: .6, y: .6, w: .4, h: .4 });
});

test("pulling an edge resizes, never below the smallest size and never inside out", () => {
  const start = { x: .2, y: .2, w: .4, h: .4 };
  assert.deepEqual(dragRect(start, "se", .1, .1), { x: .2, y: .2, w: .5, h: .5 });
  const w = dragRect(start, "w", .9, 0);
  assert.ok(Math.abs(w.w - .12) < 1e-9 && Math.abs(w.x + w.w - .6) < 1e-9);
  const n = dragRect(start, "n", 0, -1);
  assert.equal(n.y, 0);
});

test("letting go at an edge snaps like Windows: top is full, sides are halves", () => {
  assert.deepEqual(snapAt(.5, 0), FULL);
  assert.deepEqual(snapAt(0, .5), { x: 0, y: 0, w: .5, h: 1 });
  assert.deepEqual(snapAt(1, .5), { x: .5, y: 0, w: .5, h: 1 });
  assert.equal(snapAt(.5, .5), null);
});

test("clicking a window brings it to the front, closing the last one gives the app its full size back", () => {
  let d = addWindow(addWindow(EMPTY_DESK, null, "a"), null, "b");
  d = raise(d, "a");
  assert.ok(d.wins.find(w => w.id === "a")!.z > d.wins.find(w => w.id === "b")!.z);
  d = closeWindow(closeWindow(applyPreset(d, 2), "a"), "b");
  assert.deepEqual(d, { main: FULL, wins: [] });
});

test("a broken save gives an empty desk; good parts of a save are kept", () => {
  assert.deepEqual(parseDesk("{oops"), EMPTY_DESK);
  const d = parseDesk(JSON.stringify({ main: { x: 0, y: 0, w: .5, h: 1 }, wins: [{ id: "x", choice: { kind: "room", id: "focus" }, rect: { x: .5, y: 0, w: .5, h: 1 }, z: 3 }, "junk"] }));
  assert.equal(d.wins.length, 1);
  assert.deepEqual(d.wins[0].choice, { kind: "room", id: "focus" });
  assert.equal(d.main.w, .5);
});

const large = { width: 4 * MIN_WIDTH, height: 4 * MIN_HEIGHT };
const note = { kind: "note", id: "n1" } as const;
const book = { kind: "book", id: "b1" } as const;

test("a shared divider moves both rows or both columns and stops at the pane minimum", () => {
  const initial = applyPreset(EMPTY_DESK, 4);
  const moved = resizeDivider(resizeDivider(initial, large, "x", .625), large, "y", -1);
  const [a, b, c] = moved.wins;
  assert.deepEqual(moved.main, { x: 0, y: 0, w: .625, h: .25 });
  assert.deepEqual(a.rect, { x: .625, y: 0, w: .375, h: .25 });
  assert.deepEqual(b.rect, { x: 0, y: .25, w: .625, h: .75 });
  assert.deepEqual(c.rect, { x: .625, y: .25, w: .375, h: .75 });
  assert.equal(initial.main.w, .5);
  assert.equal(initial.main.h, .5);
});

test("the two three-column handles cannot cross or squeeze out the middle pane", () => {
  const d = resizeDivider(applyPreset(EMPTY_DESK, 3), large, "x2", 1);
  const left = resizeDivider(d, large, "x", 1);
  assert.deepEqual([left.main.w, ...left.wins.map(w => w.rect.w)], [.5, .25, .25]);
  const right = resizeDivider(resizeDivider(left, large, "x", 0), large, "x2", 0);
  assert.deepEqual([right.main.w, ...right.wins.map(w => w.rect.w)], [.25, .25, .5]);
  assert.equal(resizeDivider(right, large, "y", .3), right);
});

test("stack handles span only the two stacked panes", () => {
  for (const preset of ["left-stack", "right-stack"] as const) {
    const d = resizeDivider(applyPreset(EMPTY_DESK, preset), large, "x", .625);
    const { cuts } = d.layout!;
    const y = dividers(preset, cuts, large).find(g => g.axis === "y")!;
    assert.deepEqual([y.start, y.end], preset === "left-stack" ? [0, .625] : [.625, 1]);
    const moved = resizeDivider(d, large, "y", .375);
    const heights = [moved.main.h, ...moved.wins.map(w => w.rect.h)];
    assert.deepEqual(heights, preset === "left-stack" ? [.375, .625, 1] : [1, .375, .625]);
  }
});

test("every preset covers the viewport without gaps or overlapping panes after resizing", () => {
  for (const { id, label } of PRESETS) {
    let d = applyPreset(EMPTY_DESK, id);
    for (const g of dividers(id, d.layout!.cuts, large)) {
      d = resizeDivider(d, large, g.axis, g.axis === "x2" ? .72 : .35);
    }
    const view = displayDesk(d, large);
    const rects = d.layout!.order.map(id => view.rect(id)!);
    assert.ok(Math.abs(rects.reduce((sum, r) => sum + r.w * r.h, 0) - 1) < 1e-9, label);
    for (const [i, r] of rects.entries()) {
      assert.ok(r.w >= .25 && r.h >= .25 && r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 && r.y + r.h <= 1, label);
      for (const s of rects.slice(i + 1)) {
        assert.ok(r.x + r.w <= s.x || s.x + s.w <= r.x || r.y + r.h <= s.y || s.y + s.h <= r.y, label);
      }
    }
  }
});

test("shrinking clamps a divider, then shows only the active tab, without changing the saved split", () => {
  const d = resizeDivider(applyPreset(addWindow(EMPTY_DESK, note, "n"), 2), large, "x", .7);
  const saved = JSON.stringify(d);
  const minimum = { width: MIN_WIDTH * 2, height: MIN_HEIGHT };
  assert.equal(displayDesk(d, minimum).rect(MAIN)!.w, .5);
  const small = { ...minimum, width: minimum.width - 1 };
  const view = displayDesk(d, small);
  assert.equal(view.compact, true);
  assert.equal(view.layout, undefined);
  assert.equal(view.rect(MAIN), null);
  assert.deepEqual(view.rect("n"), FULL);
  assert.equal(resizeDivider(d, small, "x", .4), d);
  assert.deepEqual(displayDesk(activate(d, MAIN), small).rect(MAIN), FULL);
  assert.equal(displayDesk(d, large).rect(MAIN)!.w, .7);
  assert.equal(JSON.stringify(d), saved);
});

test("short viewports collapse stacked rows and floating windows recover their original size", () => {
  const rows = applyPreset(EMPTY_DESK, "rows");
  assert.equal(displayDesk(rows, { width: MIN_WIDTH, height: 2 * MIN_HEIGHT }).compact, false);
  assert.equal(displayDesk(rows, { width: large.width, height: 2 * MIN_HEIGHT - 1 }).compact, true);
  const rect = { x: .625, y: .625, w: .375, h: .375 };
  const d = setRect(addWindow(EMPTY_DESK, note, "n"), "n", rect);
  const small = { width: 2 * MIN_WIDTH, height: 2 * MIN_HEIGHT };
  assert.deepEqual(displayDesk(d, small).rect("n"), { x: .5, y: .5, w: .5, h: .5 });
  assert.deepEqual(displayDesk(d, large).rect("n"), rect);
});

test("moving a row divider on a narrow display preserves the user's wider column split", () => {
  const wide = resizeDivider(applyPreset(EMPTY_DESK, 4), large, "x", .7);
  const narrow = { ...large, width: MIN_WIDTH * 2 };
  const moved = resizeDivider(wide, narrow, "y", .625);
  assert.deepEqual(displayDesk(moved, narrow).rect(MAIN), { x: 0, y: 0, w: .5, h: .625 });
  assert.deepEqual(displayDesk(moved, large).rect(MAIN), { x: 0, y: 0, w: .7, h: .625 });
});

test("swapping panes preserves item identity and divider positions through a save and restore", () => {
  const d = resizeDivider(applyPreset(addWindow(EMPTY_DESK, note, "n"), 2), large, "x", .625);
  const moved = swap(d, "n", MAIN);
  assert.deepEqual(moved.layout!.order, ["n", MAIN]);
  assert.deepEqual(moved.main, d.wins[0].rect);
  assert.deepEqual(moved.wins[0].rect, d.main);
  const restored = parseDesk(JSON.stringify(moved));
  assert.deepEqual(restored.layout, moved.layout);
  assert.equal(activeId(restored), "n");
  assert.deepEqual(restored.wins[0].choice, note);
});

test("a parked pane keeps its floating bounds through reactivation, floating and closing", () => {
  const rect = { x: .125, y: .25, w: .5, h: .625 };
  const windows = setRect(addWindow(addWindow(EMPTY_DESK, note, "n"), book, "b"), "b", rect);
  const two = applyPreset(applyPreset(windows, 3), 2, 0, MAIN);
  assert.equal(displayDesk(two, large).rect("b"), null);
  const selected = activate(two, "b");
  assert.deepEqual(selected.layout!.order, [MAIN, "b"]);
  assert.equal(displayDesk(selected, large).rect("n"), null);
  const floating = floatWindow(selected, "b");
  assert.deepEqual(floating.layout!.order, [MAIN, "n"]);
  assert.deepEqual(displayDesk(floating, large).rect("b"), rect);
  assert.deepEqual(floating.wins.map(w => w.choice), [note, book]);
  const closed = closeWindow(floating, "n");
  assert.equal(closed.layout, undefined);
  assert.deepEqual(closed.main, FULL);
  assert.deepEqual(closed.wins[0].rect, rect);
  assert.deepEqual(closeWindow(closed, "b"), EMPTY_DESK);
});

test("changing a maximized tab preserves the grid and closing it clears zoom", () => {
  const d = applyPreset(addWindow(addWindow(EMPTY_DESK, note, "n"), book, "b"), 3);
  const zoomed = activate(maximize(d, "n"), "b");
  assert.deepEqual(displayDesk(zoomed, large).rect("b"), FULL);
  assert.equal(displayDesk(zoomed, large).rect("n"), null);
  assert.deepEqual(maximize(zoomed, "b").layout, d.layout);
  const closed = closeWindow(zoomed, "b");
  assert.equal(closed.zoom, undefined);
  assert.deepEqual(closed.layout!.order, [MAIN, "n"]);
  assert.ok(displayDesk(closed, large).rect(activeId(closed)));
});

test("discarding unused preset slots and closing panes leaves a distinct stacking order", () => {
  const four = applyPreset(EMPTY_DESK, 4);
  const last = four.wins[2].id;
  const two = applyPreset(four, 2, 1, last);
  assert.deepEqual(two.wins.map(w => [w.id, w.z]), [[last, 1]]);
  const withFloats = addWindow(addWindow(two, note, "n"), book, "b");
  const afterClose = closeWindow(withFloats, "n");
  assert.deepEqual(afterClose.wins.map(w => [w.id, w.z]), [[last, 1], ["b", 2]]);
  assert.equal(closeWindow(afterClose, "already-closed"), afterClose);
});

test("corner and bottom snaps put the selected pane in the previewed slot", () => {
  const d = addWindow(EMPTY_DESK, note, "n");
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, 1]]) {
    const preview = snapAt(x, y)!;
    const snapped = snapWindow(d, "n", preview);
    assert.equal(snapped.layout!.preset, x === .5 ? "rows" : 4);
    assert.deepEqual(displayDesk(snapped, large).rect("n"), preview);
    assert.deepEqual(freeLayout(snapped).wins.find(w => w.id === "n")!.rect, d.wins[0].rect);
  }
});

test("invalid saves cannot hide the main pane or introduce duplicate IDs and stale selections", () => {
  const saved = {
    active: "deleted", zoom: "deleted", layout: { preset: 2, order: ["x", "x"] },
    wins: [
      { id: "x", z: 99, choice: note, rect: { x: -1, y: 42, w: 3, h: .5 } },
      { id: "x", z: 99, choice: { kind: "unknown", id: "x" } },
      { id: MAIN, z: -1, choice: { kind: "book", id: "a".repeat(257) } },
      null, [], "bad",
    ],
  };
  const d = parseDesk(JSON.stringify(saved));
  assert.equal(d.layout, undefined);
  assert.equal(activeId(d), MAIN);
  assert.equal(d.zoom, undefined);
  assert.deepEqual(d.main, FULL);
  assert.deepEqual(d.wins.map(w => w.choice), [note, null, null]);
  assert.deepEqual(d.wins[0].rect, { x: 0, y: .5, w: 1, h: .5 });
  assert.equal(new Set([MAIN, ...d.wins.map(w => w.id)]).size, 4);
  assert.deepEqual(d.wins.map(w => w.z).sort(), [1, 2, 3]);
  assert.ok(d.wins.every(w => w.floating));
});

test("corrupt divider ratios are constrained before displaying a saved layout", () => {
  const d = parseDesk(JSON.stringify({
    wins: [{ id: "n", choice: note }, { id: "b", choice: book }],
    layout: { preset: 3, order: [MAIN, "n", "b"], cuts: { x: 8, x2: -1, y: "oops" } },
  }));
  const view = displayDesk(d, large);
  assert.deepEqual([MAIN, "n", "b"].map(id => view.rect(id)!.w), [.5, .25, .25]);
  assert.ok(Object.values(view.layout!.cuts).every(Number.isFinite));
});

test("old three-column saves migrate to a working layout and overlong saves respect the pane limit", () => {
  const saved = { main: { ...FULL, w: 1 / 3 }, wins: [{ id: "n", choice: note }, { id: "b", choice: book }] };
  const d = parseDesk(JSON.stringify(saved));
  assert.deepEqual(d.layout!.order, [MAIN, "n", "b"]);
  assert.equal(d.layout!.preset, 3);
  assert.deepEqual(d.wins.map(w => w.choice), [note, book]);
  const capped = parseDesk(JSON.stringify({ wins: Array.from({ length: MAX_WINDOWS + 1 }, (_, i) => ({ id: "w" + i })) }));
  assert.equal(capped.wins.length, MAX_WINDOWS);
  assert.equal(addWindow(capped), capped);
});
