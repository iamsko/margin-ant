// A space cover is a picture or a short clip, shown in a frame the person can move and zoom.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FRAME, MAX_ZOOM, clipboardCover, coverKind, coverMoves, coverTrouble, frameStyle, panFrame, parseFrame, serializeFrame, zoomFrame,
} from "../src/lib/coverFrame.ts";

test("pictures, GIFs and the two video kinds the app can play are covers", () => {
  for (const name of ["a.png", "b.JPG", "c.jpeg", "d.jfif", "e.gif", "f.webp", "g.bmp", "h.avif"]) assert.equal(coverKind(name), "image", name);
  for (const name of ["a.mp4", "B.WEBM"]) assert.equal(coverKind(name), "video", name);
  for (const name of ["a.pdf", "b.mov", "c.exe", "d", "", "e.svg"]) assert.equal(coverKind(name), null, name);
  assert.equal(coverKind("http://folio-media.localhost/cover-1.webm"), "video");
});

test("clips, GIFs and animated pictures are covers that move", () => {
  for (const name of ["a.mp4", "b.webm", "c.GIF", "http://folio-media.localhost/cover-1.webp?n=2"]) assert.equal(coverMoves(name), true, name);
  for (const name of ["a.png", "b.jpg", "c.pdf"]) assert.equal(coverMoves(name), false, name);
});

test("a cover without saved framing sits in the middle, unzoomed and filling the frame", () => {
  assert.deepEqual(parseFrame(null), DEFAULT_FRAME);
  assert.deepEqual(parseFrame("not json"), DEFAULT_FRAME);
  assert.deepEqual(DEFAULT_FRAME, { x: 50, y: 50, zoom: 1, fit: "fill" });
});

test("saved framing comes back, and impossible values are pulled into range", () => {
  const frame = { x: 10, y: 90, zoom: 2, fit: "fill" as const };
  assert.deepEqual(parseFrame(serializeFrame(frame)), frame);
  assert.deepEqual(parseFrame('{"x":-5,"y":500,"zoom":99,"fit":"sideways"}'), { x: 0, y: 100, zoom: MAX_ZOOM, fit: "fill" });
});

test("untouched framing saves nothing", () => {
  assert.equal(serializeFrame(DEFAULT_FRAME), null);
  assert.equal(serializeFrame({ x: 50.001, y: 50, zoom: 1, fit: "fill" }), null);
});

test("dragging moves the picture with the pointer, only where it is larger than the frame", () => {
  // A 900x600 picture in a 480x270 frame is shown 480x320: it can move up and down only.
  const frame = panFrame(DEFAULT_FRAME, { dx: 40, dy: 25 }, { width: 480, height: 270 }, { width: 900, height: 600 });
  assert.equal(frame.x, 50);
  assert.equal(frame.y, 0); // 25 of the 50 hidden pixels, dragged down from the middle
});

test("zooming in lets the picture move sideways too, and never past its edges", () => {
  const zoomed = zoomFrame(DEFAULT_FRAME, 2);
  const moved = panFrame(zoomed, { dx: -120, dy: 0 }, { width: 480, height: 270 }, { width: 900, height: 600 });
  assert.equal(moved.x, 75); // 120 of 480 hidden pixels
  assert.equal(panFrame(zoomed, { dx: -5000, dy: 5000 }, { width: 480, height: 270 }, { width: 900, height: 600 }).x, 100);
  assert.equal(zoomFrame(DEFAULT_FRAME, 0.2).zoom, 1);
  assert.equal(zoomFrame(DEFAULT_FRAME, 40).zoom, MAX_ZOOM);
});

test("showing the whole picture ignores moving and zooming", () => {
  const whole = { x: 20, y: 20, zoom: 3, fit: "whole" as const };
  assert.deepEqual(frameStyle(whole), { objectFit: "contain", objectPosition: "50% 50%", transform: "none", transformOrigin: "50% 50%" });
  assert.deepEqual(panFrame(whole, { dx: 50, dy: 50 }, { width: 480, height: 270 }, { width: 900, height: 600 }), whole);
});

test("framing becomes the same style wherever the cover is shown", () => {
  assert.deepEqual(frameStyle({ x: 25, y: 75, zoom: 1.5, fit: "fill" }), {
    objectFit: "cover", objectPosition: "25% 75%", transform: "scale(1.5)", transformOrigin: "25% 75%",
  });
});

test("a cover that cannot be shown says what to do about it", () => {
  assert.match(coverTrouble("cover-1.mp4", "Mozilla/5.0 (X11; Linux x86_64)"), /gstreamer1\.0-libav.*WebM/);
  assert.match(coverTrouble("cover-1.mp4", "Mozilla/5.0 (Windows NT 10.0)"), /cannot play that clip/);
  assert.doesNotMatch(coverTrouble("cover-1.webm", "Mozilla/5.0 (X11; Linux x86_64)"), /libav/);
  assert.match(coverTrouble("cover-1.avif", "Mozilla/5.0 (Windows NT 10.0)"), /PNG or JPG/);
});

const file = (name: string, type: string) => ({ name, type });

test("a pasted clip or GIF wins over the still picture copied with it", () => {
  const files = [file("image.png", "image/png"), file("dance.gif", "image/gif")];
  assert.deepEqual(clipboardCover({ files, html: "" }), { kind: "file", file: files[1] });
});

test("a GIF copied from a web page is fetched from its address so it keeps moving", () => {
  const files = [file("image.png", "image/png")];
  const html = '<meta charset="utf-8"><img src="https://media.example.com/cat.gif?size=2&amp;x=1" alt="cat">';
  assert.deepEqual(clipboardCover({ files, html }), { kind: "address", address: "https://media.example.com/cat.gif?size=2&x=1" });
});

test("a copied picture or screenshot is used as it is", () => {
  const files = [file("image.png", "image/png")];
  assert.deepEqual(clipboardCover({ files, html: '<img src="https://example.com/photo.jpg">' }), { kind: "file", file: files[0] });
});

test("a pasted link to a picture or clip is used, other text is not", () => {
  assert.deepEqual(clipboardCover({ files: [], html: "", text: " https://example.com/clip.mp4 " }), { kind: "address", address: "https://example.com/clip.mp4" });
  for (const text of ["hello", "https://example.com/page", "http://example.com/a.gif", "https://example.com/a.gif and more"]) {
    assert.equal(clipboardCover({ files: [], html: "", text }), null, text);
  }
});

test("a pasted file that cannot be a cover is reported", () => {
  assert.deepEqual(clipboardCover({ files: [file("report.pdf", "application/pdf")], html: "" }), { kind: "unsupported", name: "report.pdf" });
});
