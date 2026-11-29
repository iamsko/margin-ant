// One command releases a new version, so the version number must change everywhere at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore plain JavaScript module
import { nextVersion, readVersion, setVersion, VERSION_FILES } from "../scripts/version.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");

test("a beta moves to the next beta, a finished version to the next fix", () => {
  assert.equal(nextVersion("0.1.0-beta.3"), "0.1.0-beta.4");
  assert.equal(nextVersion("0.1.0-beta.9"), "0.1.0-beta.10");
  assert.equal(nextVersion("0.1.0"), "0.1.1");
  assert.throws(() => nextVersion("one"));
});

test("setting a version changes every file that records it", () => {
  const copy = mkdtempSync(join(tmpdir(), "marginant-version-"));
  for (const file of VERSION_FILES) {
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    cpSync(join(app, file), join(copy, file));
  }
  const before = readVersion(copy);
  setVersion(copy, "7.8.9-beta.1");
  assert.equal(readVersion(copy), "7.8.9-beta.1");
  for (const file of VERSION_FILES) {
    const text = readFileSync(join(copy, file), "utf8");
    assert.ok(text.includes("7.8.9-beta.1"), file);
    if (file !== "package-lock.json" && file !== "src-tauri/Cargo.lock") assert.ok(!text.includes(`"${before}"`), file);
  }
  assert.throws(() => setVersion(copy, "next"));
  rmSync(copy, { recursive: true, force: true });
});

test("the app's own files agree on the version", () => {
  const version = readVersion(app);
  for (const file of VERSION_FILES) assert.ok(readFileSync(join(app, file), "utf8").includes(version), file);
});
