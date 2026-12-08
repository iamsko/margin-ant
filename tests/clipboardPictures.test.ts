// The Linux app's web view gives a paste event nothing at all when the clipboard holds a
// picture, so the app reads the picture itself and pastes it again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hidesPictures, picturesOnClipboard, recoverPicturePaste, type ClipboardPicture } from "../src/lib/clipboardPictures.ts";

const LINUX_APP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/60.5 Safari/605.1.15";
const WINDOWS_APP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
const LINUX_CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const MAC_APP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

const item = (types: string[], bytes = "pixels"): ClipboardPicture => ({
  types,
  getType: async (type) => new Blob([bytes], { type }),
});

function paste(types: string[], extra: { isTrusted?: boolean } = {}) {
  const seen = { prevented: 0, stopped: 0 };
  const target = new EventTarget();
  return {
    seen,
    target,
    event: {
      isTrusted: true,
      clipboardData: { types },
      target,
      preventDefault: () => { seen.prevented += 1; },
      stopImmediatePropagation: () => { seen.stopped += 1; },
      ...extra,
    },
  };
}

test("only the Linux app needs to read the clipboard itself", () => {
  assert.equal(hidesPictures(LINUX_APP), true);
  for (const agent of [WINDOWS_APP, LINUX_CHROME, MAC_APP]) assert.equal(hidesPictures(agent), false, agent);
});

test("each picture on the clipboard becomes one file, whatever forms it is offered in", async () => {
  const files = await picturesOnClipboard(async () => [item(["image/png", "image/jpeg"]), item(["text/plain"]), item(["image/svg+xml"], "<svg/>")]);
  assert.deepEqual(files.map((file) => [file.name, file.type]), [["image.png", "image/png"], ["image.svg", "image/svg+xml"]]);
  assert.equal(await files[0].text(), "pixels");
});

test("an empty paste is held back and sent again with the picture", async () => {
  const { event, seen, target } = paste([]);
  const sent: [EventTarget, File[]][] = [];
  const work = recoverPicturePaste(event, async () => [item(["image/png"])], (to, files) => sent.push([to, files]));
  assert.deepEqual(seen, { prevented: 1, stopped: 1 }, "held back before the page sees it");
  await work;
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], target);
  assert.deepEqual(sent[0][1].map((file) => file.name), ["image.png"]);
});

test("pastes the page can read are left alone", () => {
  for (const types of [["text/plain"], ["Files"], ["text/html", "text/plain"]]) {
    const { event, seen } = paste(types);
    assert.equal(recoverPicturePaste(event, async () => assert.fail("read"), () => assert.fail("sent")), null);
    assert.deepEqual(seen, { prevented: 0, stopped: 0 });
  }
});

test("the picture sent again is not read a second time", () => {
  const { event, seen } = paste([], { isTrusted: false });
  assert.equal(recoverPicturePaste(event, async () => assert.fail("read"), () => assert.fail("sent")), null);
  assert.deepEqual(seen, { prevented: 0, stopped: 0 });
});

test("an empty clipboard, or one that cannot be read, pastes nothing and raises nothing", async () => {
  for (const read of [async () => [], async () => [item(["text/plain"])], async () => { throw new Error("denied"); }]) {
    await recoverPicturePaste(paste([]).event, read, () => assert.fail("sent"));
  }
});
