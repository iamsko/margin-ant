// How each space's folder looks: its shape, tab colour, the paper inside and the name label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LOOK, TAB_COLORS, cleanLook, parseLooks, serializeLooks, withLook } from "../src/lib/folderLook.ts";

test("a space with nothing saved is a folder that matches its picture", () => {
  assert.deepEqual(cleanLook(undefined), DEFAULT_LOOK);
  assert.equal(DEFAULT_LOOK.shape, "folder");
  assert.equal(DEFAULT_LOOK.tab, "match");
});

test("unknown or broken values fall back one by one", () => {
  assert.deepEqual(cleanLook({ shape: "circle", tab: "neon", paper: "yes", label: true }), { ...DEFAULT_LOOK, label: true });
  assert.deepEqual(cleanLook({ shape: "square", tab: "navy" }), { ...DEFAULT_LOOK, shape: "square", tab: "navy" });
});

test("every tab colour but match has a colour", () => {
  for (const [key, hex] of Object.entries(TAB_COLORS)) assert.match(hex, /^#[0-9a-f]{6}$/i, key);
  assert.equal("match" in TAB_COLORS, false);
});

test("saved looks read back, and bad text reads as nothing", () => {
  const looks = withLook({}, "a", { ...DEFAULT_LOOK, tab: "rust" });
  assert.deepEqual(parseLooks(serializeLooks(looks)), looks);
  assert.deepEqual(parseLooks("not json"), {});
  assert.deepEqual(parseLooks(null), {});
  assert.deepEqual(parseLooks('{"a":{"tab":"sea"},"b":7}'), { a: { ...DEFAULT_LOOK, tab: "sea" } });
});

test("going back to the default look forgets the space", () => {
  const looks = withLook({ a: { ...DEFAULT_LOOK, paper: false } }, "a", DEFAULT_LOOK);
  assert.deepEqual(looks, {});
});
