// The eight themes, how an old saved name becomes one of them, and how a theme is put on the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THEMES, applyTheme, themeFrom, themeInfo } from "../src/lib/themes.ts";

const fakeRoot = () => {
  const a: Record<string, string> = {};
  return { a, style: {} as Record<string, string>, setAttribute: (k: string, v: string) => { a[k] = v; } } as unknown as HTMLElement & { a: Record<string, string> };
};

test("there are exactly eight themes, each with a unique id and a scheme", () => {
  assert.deepEqual(THEMES.map(t => t.id), ["stone", "linen", "studio", "vellum", "dusk", "graphite", "obsidian", "picture"]);
  assert.equal(new Set(THEMES.map(t => t.id)).size, 8);
  assert.deepEqual(THEMES.map(t => t.scheme), ["light", "light", "light", "light", "dark", "dark", "dark", "dark"]);
});

test("every theme the app used to have maps to one of today's", () => {
  const old = { warm: "linen", sage: "linen", rose: "linen", light: "studio", sky: "studio", dark: "graphite", glass: "graphite", midnight: "obsidian", ember: "dusk" };
  for (const [from, to] of Object.entries(old)) assert.equal(themeFrom(from), to, from);
  for (const t of THEMES) assert.equal(themeFrom(t.id), t.id);
  assert.equal(themeFrom("  DUSK "), "dusk");
  assert.equal(themeFrom(" Stone"), "stone");
  assert.equal(themeFrom("nonsense"), "linen");
  assert.equal(themeFrom(undefined), "linen");
});

test("a theme names itself and its scheme on the page", () => {
  const r = fakeRoot();
  applyTheme(r, "obsidian");
  assert.deepEqual(r.a, { "data-theme": "obsidian", "data-scheme": "dark" });
  applyTheme(r, "studio");
  assert.deepEqual(r.a, { "data-theme": "studio", "data-scheme": "light" });
  assert.equal(themeInfo("linen").scheme, "light");
});
