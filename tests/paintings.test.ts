// Covers can start from a painting that ships with the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { PAINTINGS, readPainting } from "../src/lib/paintings.ts";
import { parseFrame, serializeFrame } from "../src/lib/coverFrame.ts";

const folder = new URL("../public/paintings/", import.meta.url);

/** Width and height as a JPEG states them. */
function jpegSize(bytes: Buffer) {
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], "not a JPEG");
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1];
    // The frame header carries the size; C4, C8 and CC share the range but mean something else.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("no size found");
}

test("ten paintings are offered, each named once", () => {
  assert.equal(PAINTINGS.length, 10);
  assert.equal(new Set(PAINTINGS.map((painting) => painting.id)).size, 10);
  for (const painting of PAINTINGS) {
    assert.ok(painting.title && painting.artist, painting.id);
  }
});

test("every painting ships a sharp, small cover and a square preview", () => {
  for (const painting of PAINTINGS) {
    const full = new URL(`full/${painting.id}.jpg`, folder);
    const preview = new URL(`thumbs/${painting.id}.jpg`, folder);
    assert.ok(existsSync(full) && existsSync(preview), painting.id);
    assert.ok(statSync(full).size < 800 * 1024, `${painting.id} is too heavy`);
    const size = jpegSize(readFileSync(full));
    assert.ok(Math.min(size.width, size.height) >= 1200, `${painting.id} is too small`);
    const square = jpegSize(readFileSync(preview));
    assert.equal(square.width, square.height, painting.id);
  }
});

test("no picture ships without being offered", () => {
  const offered = PAINTINGS.map((painting) => `${painting.id}.jpg`).sort();
  assert.deepEqual(readdirSync(new URL("full/", folder)).sort(), offered);
  assert.deepEqual(readdirSync(new URL("thumbs/", folder)).sort(), offered);
});

test("each painting starts framed where it was chosen to look, and the framing is saved", () => {
  for (const painting of PAINTINGS) {
    assert.equal(painting.frame.zoom, 1, painting.id);
    assert.deepEqual(parseFrame(serializeFrame(painting.frame)), painting.frame, painting.id);
  }
});

test("a chosen painting is read from the app as a picture file", async () => {
  const asked: string[] = [];
  const get = async (address: string) => {
    asked.push(address);
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  };
  const file = await readPainting(PAINTINGS[0], get);
  assert.deepEqual(asked, [`/paintings/full/${PAINTINGS[0].id}.jpg`]);
  assert.equal(file.name, `${PAINTINGS[0].id}.jpg`);
  assert.equal(file.type, "image/jpeg");
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9]);
});

test("a painting that cannot be opened says so in plain words", async () => {
  const missing = async () => new Response("not here", { status: 404 });
  await assert.rejects(readPainting(PAINTINGS[0], missing), /That painting could not be opened/);
});
