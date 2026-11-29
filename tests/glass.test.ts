// Blur is offered only where the system can do it, and the glass settings are remembered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canBlur, glassBlur, glassSolid, saveGlassBlur, saveGlassSolid } from "../src/lib/glass.ts";

const store = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, String(value)),
} as Storage;

test("only Windows can blur what is behind the window", () => {
  assert.equal(canBlur("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/140"), true);
  assert.equal(canBlur("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15"), false);
});

test("blur starts on and a choice to turn it off is kept", () => {
  assert.equal(glassBlur(), true);
  saveGlassBlur(false);
  assert.equal(glassBlur(), false);
});

test("how solid stays between see-through and nearly solid", () => {
  assert.equal(glassSolid(), 0);
  saveGlassSolid(250);
  assert.equal(glassSolid(), 90);
  saveGlassSolid(-5);
  assert.equal(glassSolid(), 0);
});
