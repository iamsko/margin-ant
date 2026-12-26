// The picture or video behind the app: what is remembered, how it is framed, and how the words stay readable on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addBackdrop, autoLook, blend, changeLook, currentBackdrop, enlargement, EMPTY, KEEP, isSaved, linksFrom, NEW_LOOK, PRESETS, renameSaved, pageLook, pan, parseBackdrops, placeBox, readColours, removeBackdrop, removeSaved, saveCurrent, showSaved, usePreset, type Backdrop } from "../src/lib/backdrop.ts";
import { contrast } from "../src/lib/textLook.ts";

const item = (id: string, more: Partial<Backdrop> = {}): Backdrop =>
  ({ id, url: `http://folio-media.localhost/backdrop-${id}.jpg`, path: `backdrop-${id}.jpg`, kind: "still", width: 4000, height: 3000, thumb: "", tint: "#335577", palette: [], bright: 220, dark: 20, look: NEW_LOOK, ...more });

test("nothing saved, or something damaged, is an empty shelf", () => {
  for (const raw of [null, "", "{", "[]", '{"items":[{"url":5}]}', '{"items":"x"}']) assert.deepEqual(parseBackdrops(raw), EMPTY);
});

test("what is saved comes back, with every setting held inside its range", () => {
  const kept = addBackdrop(EMPTY, item("a")).state;
  assert.deepEqual(parseBackdrops(JSON.stringify(kept)), kept);
  const wild = { ...kept, items: [{ ...item("a"), look: { ...NEW_LOOK, blur: 9e9, dim: -4, tone: "pink", speed: "fast" }, tint: "red;}" }] };
  const read = parseBackdrops(JSON.stringify(wild)).items[0];
  assert.equal(read.look.blur, 80);
  assert.equal(read.look.dim, 0);
  assert.equal(read.look.tone, "dark");
  assert.equal(read.look.speed, 1);
  assert.match(read.tint, /^#[0-9a-f]{6}$/);
});

test("a new picture is shown at once and keeps the look, but not the framing, of the last one", () => {
  let state = addBackdrop(EMPTY, item("a")).state;
  state = changeLook(state, { blur: 12, x: 10, zoom: 3 });
  state = addBackdrop(state, item("b")).state;
  const now = currentBackdrop(state)!;
  assert.equal(now.id, "b");
  assert.deepEqual([now.look.blur, now.look.x, now.look.zoom], [12, 50, 1]);
  assert.equal(state.items.find((i) => i.id === "a")!.look.zoom, 3);
});

test("the shelf keeps the newest few and says which files are no longer needed", () => {
  let state = EMPTY, dropped: string[] = [];
  for (let i = 0; i <= KEEP; i++) { const next = addBackdrop(state, item(`p${i}`)); state = next.state; dropped = dropped.concat(next.dropped.map((d) => d.id)); }
  assert.equal(state.items.length, KEEP);
  assert.deepEqual(dropped, ["p0"]);
  const gone = removeBackdrop(state, currentBackdrop(state)!.id).state;
  assert.equal(currentBackdrop(gone)!.id, `p${KEEP - 1}`);
});

const wide = { width: 4000, height: 3000 }, screen = { width: 1600, height: 900 };

test("a picture fills the window without stretching, and follows the framing", () => {
  assert.deepEqual(placeBox(wide, screen, { ...NEW_LOOK, x: 50, y: 0 }), { x: 0, y: 0, width: 1600, height: 1200 });
  assert.deepEqual(placeBox(wide, screen, { ...NEW_LOOK, x: 100, y: 100, zoom: 2 }), { x: -1600, y: -1500, width: 3200, height: 2400 });
});

test("a tall picture can be shown whole, in the middle", () => {
  assert.deepEqual(placeBox({ width: 1000, height: 2000 }, screen, { ...NEW_LOOK, fit: "whole" }), { x: 575, y: 0, width: 450, height: 900 });
});

test("dragging moves the picture exactly with the pointer, whether it is larger or smaller than the window", () => {
  for (const [media, look] of [[wide, { ...NEW_LOOK, zoom: 2 }], [{ width: 1000, height: 2000 }, { ...NEW_LOOK, fit: "whole" as const }]] as const) {
    const before = placeBox(media, screen, look);
    const after = placeBox(media, screen, { ...look, ...pan(look, { dx: 40, dy: 0 }, screen, media) });
    assert.ok(Math.abs(after.x - before.x - 40) < 0.01);
  }
  // It stops at its own edge instead of leaving a gap.
  assert.equal(pan({ ...NEW_LOOK, x: 0 }, { dx: 500, dy: 0 }, screen, { width: 4000, height: 900 }).x, 0);
});

test("it is known when a picture has to be enlarged", () => {
  assert.equal(enlargement(wide, screen, NEW_LOOK), 0.4);
  assert.equal(enlargement({ width: 800, height: 450 }, screen, NEW_LOOK), 2);
});

test("words stay readable whatever is chosen, over any picture", () => {
  for (const tone of ["dark", "light"] as const) for (const dim of [0, 30, 80]) for (const glass of [0, 50, 100]) for (const light of [-100, 0, 100]) for (const glassTint of [0, 100]) for (const tint of ["#ffee00", "#101040", "#cc3333"]) {
    const page = pageLook(item("a", { tint, bright: 255, dark: 0, look: { ...NEW_LOOK, tone, dim, glass, side: glass, light, glassTint } }));
    const ink = tone === "dark" ? "#f3f2ef" : "#1d1d1f";
    for (const worst of [page.brightest, page.darkest]) for (const solid of [page.solid, page.sideSolid]) {
      const grey = "#" + Math.round(worst).toString(16).padStart(2, "0").repeat(3);
      const got = contrast(ink, blend(page.paper, grey, solid / 100));
      assert.ok(got >= 4.3, `${tone} dim ${dim} glass ${glass} light ${light} tint ${glassTint} ${tint}: ${got}`);
    }
  }
  // A dark picture already suits light words, so it can show through almost untouched.
  assert.ok(pageLook(item("a", { bright: 40, dark: 0, look: { ...NEW_LOOK, glass: 100 } })).solid < 15);
});

test("a look saved before there were side panels keeps them as they were", () => {
  const { side: _, ...old } = { ...NEW_LOOK, glass: 80 };
  const read = parseBackdrops(JSON.stringify({ ...addBackdrop(EMPTY, item("a")).state, items: [{ ...item("a"), look: old }] }));
  assert.equal(read.items[0].look.side, 80);
});

test("Auto calms a bright picture and leaves a dark one alone", () => {
  assert.ok(autoLook(item("a", { bright: 250, dark: 90 })).dim! > autoLook(item("a", { bright: 70, dark: 0 })).dim!);
});

test("the picture's own colour is found, not a muddy average", () => {
  const pixels = new Uint8ClampedArray([...Array(60)].flatMap(() => [120, 120, 120, 255]).concat([...Array(40)].flatMap(() => [20, 90, 200, 255])));
  const { tint, bright, dark, palette } = readColours(pixels);
  assert.ok(palette.length >= 1 && palette.length <= 5);
  const [r, , b] = [1, 3, 5].map((at) => parseInt(tint.slice(at, at + 2), 16));
  assert.ok(b > r + 60, tint);
  assert.ok(bright >= 118 && dark <= 90);
});

test("a paste gives the best copy first: the linked original, then the copied picture", () => {
  assert.deepEqual(linksFrom({ text: " https://pin.it/abc ", html: "" }), ["https://pin.it/abc"]);
  assert.deepEqual(linksFrom({ text: "www.pinterest.com/pin/12/", html: "" }), ["https://www.pinterest.com/pin/12/"]);
  assert.deepEqual(linksFrom({ text: "", html: '<img alt="" src="https://i.pinimg.com/736x/a/b.jpg?x=1&amp;y=2">' }), ["https://i.pinimg.com/736x/a/b.jpg?x=1&y=2"]);
  assert.deepEqual(linksFrom({ text: "just some words", html: "<p>just some words</p>" }), []);
  assert.deepEqual(linksFrom({ text: "", html: '<img src="data:image/png;base64,AA">' }), []);
});

test("a ready-made look changes how the picture looks, never which part of it shows", () => {
  let state = changeLook(addBackdrop(EMPTY, item("a")).state, { x: 20, zoom: 2, tone: "light" });
  for (const preset of PRESETS) {
    state = usePreset(state, preset.id);
    const { look } = currentBackdrop(state)!;
    assert.deepEqual([look.x, look.zoom, look.tone], [20, 2, "light"], preset.id);
    assert.deepEqual(look, { ...look, ...preset.look }, preset.id);
  }
});

test("a saved one brings back both the picture and its look", () => {
  let state = changeLook(addBackdrop(EMPTY, item("a")).state, { blur: 20, zoom: 2 });
  state = saveCurrent(state, "s1", "  Rainy night ");
  assert.equal(isSaved(state), true);
  state = changeLook(state, { blur: 0 });
  assert.equal(isSaved(state), false);
  state = addBackdrop(state, item("b")).state;
  state = showSaved(state, "s1");
  assert.equal(state.current, "a");
  assert.deepEqual([currentBackdrop(state)!.look.blur, currentBackdrop(state)!.look.zoom], [20, 2]);
  assert.equal(state.saved[0].name, "Rainy night");
  assert.equal(renameSaved(state, "s1", "Calm").saved[0].name, "Calm");
  assert.equal(renameSaved(state, "s1", "   ").saved[0].name, "Rainy night");
  assert.deepEqual(parseBackdrops(JSON.stringify(state)), state);
});

test("a saved one keeps its picture, however many come after it, until it is removed itself", () => {
  let state = saveCurrent(addBackdrop(EMPTY, item("kept")).state, "s1", "Kept");
  for (let i = 0; i < KEEP + 3; i++) { const next = addBackdrop(state, item(`p${i}`)); state = next.state; assert.ok(next.dropped.every((d) => d.id !== "kept")); }
  let next = removeBackdrop(state, "kept");
  assert.equal(next.dropped.length, 0);
  assert.equal(next.state.items.find((i) => i.id === "kept")!.hidden, true);
  assert.equal(showSaved(next.state, "s1").current, "kept");
  next = removeSaved(next.state, "s1");
  assert.deepEqual(next.dropped.map((d) => d.id), ["kept"]);
  assert.equal(next.state.saved.length, 0);
});

test("a saved one without its picture is not kept", () => {
  const state = saveCurrent(addBackdrop(EMPTY, item("a")).state, "s1", "One");
  assert.deepEqual(parseBackdrops(JSON.stringify({ ...state, saved: [...state.saved, { id: "s2", name: "Lost", item: "zzz", look: NEW_LOOK }] })).saved.map((s) => s.id), ["s1"]);
});
