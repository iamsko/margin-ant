// The app used to be packaged as "sko". Both packages hold the same files, so the new one
// must declare that it takes over, or Linux refuses to install it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));

test("the new Linux package replaces the old one", () => {
  assert.deepEqual(config.bundle.linux?.deb?.replaces, ["sko"]);
  assert.deepEqual(config.bundle.linux?.deb?.conflicts, ["sko"]);
});

test("the Linux package asks for what plays video covers", () => {
  assert.deepEqual(config.bundle.linux?.deb?.recommends, ["gstreamer1.0-plugins-good", "gstreamer1.0-libav"]);
});

test("the app keeps its identity, so people keep their notes", () => {
  assert.equal(config.identifier, "com.folionotes.app");
});
