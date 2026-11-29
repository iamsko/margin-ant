// Windows shows the publisher in a file's properties and security messages. Without one,
// Tauri takes it from the app's identifier, which still carries the old name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));

test("the app names Margin Ant as its publisher", () => {
  assert.equal(config.bundle.publisher, "Margin Ant");
  assert.equal(config.bundle.copyright, "© 2026 Margin Ant");
});
