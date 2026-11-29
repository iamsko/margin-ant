// Updating must never lose writing: notes are saved before the download starts and again
// just before the app restarts, because someone may keep typing while it downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runUpdate, type InstallResult } from "../src/lib/updateFlow.ts";

const installed: InstallResult = { readyToRestart: true, savedPath: null, message: "Update installed." };
const saved: InstallResult = { readyToRestart: false, savedPath: "/home/a/Downloads/x.deb", message: "Saved." };

function steps(result: InstallResult, saveFailsOn = 0) {
  const done: string[] = [];
  let saves = 0;
  return {
    done,
    save: async () => { done.push("save"); if (++saves === saveFailsOn) throw new Error("disk full"); },
    install: async () => { done.push("install"); return result; },
    restart: async () => { done.push("restart"); },
  };
}

test("notes are saved before the download and again before the restart", async () => {
  const s = steps(installed);
  await runUpdate(s);
  assert.deepEqual(s.done, ["save", "install", "save", "restart"]);
});

test("the app does not restart when the update was only saved to Downloads", async () => {
  const s = steps(saved);
  assert.equal(await runUpdate(s), saved);
  assert.deepEqual(s.done, ["save", "install"]);
});

test("nothing is downloaded when notes cannot be saved first", async () => {
  const s = steps(installed, 1);
  await assert.rejects(runUpdate(s), /disk full/);
  assert.deepEqual(s.done, ["save"]);
});

test("the app stays open when the last save fails", async () => {
  const s = steps(installed, 2);
  await assert.rejects(runUpdate(s), /disk full/);
  assert.deepEqual(s.done, ["save", "install", "save"]);
});

test("updating from a screen with nothing to save still restarts", async () => {
  const s = steps(installed);
  await runUpdate({ install: s.install, restart: s.restart });
  assert.deepEqual(s.done, ["install", "restart"]);
});
