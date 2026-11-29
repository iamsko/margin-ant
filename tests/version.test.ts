// One command releases a new version, so the version number must change everywhere at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore plain JavaScript module
import { nextVersion, readVersion, setVersion, versionName, VERSION_FILES } from "../scripts/version.mjs";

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
  // The window's title bar names the version the way the website does.
  assert.match(readFileSync(join(copy, "src-tauri/tauri.conf.json"), "utf8"), /"title": "Margin Ant \| 7\.8\.9 Beta 1"/);
  assert.throws(() => setVersion(copy, "next"));
  rmSync(copy, { recursive: true, force: true });
});

test("the window title matches the app's own version", () => {
  const [number, beta] = readVersion(app).split("-beta.");
  const config = JSON.parse(readFileSync(join(app, "src-tauri/tauri.conf.json"), "utf8"));
  assert.equal(config.app.windows[0].title, `Margin Ant | ${number.replace(/\.0$/, "")}${beta ? ` Beta ${beta}` : ""}`);
});

test("a finished version is named without the last zero", () => {
  assert.equal(versionName("0.1.0-beta.4"), "0.1 Beta 4");
  assert.equal(versionName("0.2.0"), "0.2");
  assert.equal(versionName("1.2.10"), "1.2.10");
});

test("the app's own files agree on the version", () => {
  const version = readVersion(app);
  for (const file of VERSION_FILES) assert.ok(readFileSync(join(app, file), "utf8").includes(version), file);
});
