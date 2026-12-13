// Note picture imports: when to shrink, to what size and format, and what is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_IMPORT_BYTES,
  MAX_LONG_SIDE,
  MAX_SOURCE_BYTES,
  RESIZE_ABOVE_BYTES,
  acceptCandidate,
  extensionFor,
  firstStep,
  mayHaveAlpha,
  needsReencode,
  outputCandidates,
  outputFileName,
  targetSize,
} from "../src/lib/imageImportPlan.ts";

const MB = 1024 * 1024;

test("targetSize caps the longer side and keeps the aspect ratio", () => {
  assert.deepEqual(targetSize(6000, 4000), { width: 2560, height: 1707 });
  assert.deepEqual(targetSize(3000, 8000), { width: 960, height: 2560 });
  assert.deepEqual(targetSize(1200, 800), { width: 1200, height: 800 });
  assert.deepEqual(targetSize(MAX_LONG_SIDE, 10), { width: MAX_LONG_SIDE, height: 10 });
  assert.deepEqual(targetSize(100000, 1), { width: 2560, height: 1 });
});

test("non-pictures are refused with the supported types", () => {
  const step = firstStep("application/pdf", 1000, "C:\\docs\\report.pdf");
  assert.equal(step.kind, "reject");
  assert.match(step.kind === "reject" ? step.message : "", /"report\.pdf" is not a picture.*PNG, JPG/);
});

test("GIF and SVG are kept as-is under the cap and refused above it", () => {
  assert.deepEqual(firstStep("image/gif", 14 * MB), { kind: "keep" });
  assert.deepEqual(firstStep("image/svg+xml", 1000), { kind: "keep" });
  const big = firstStep("image/gif", MAX_IMPORT_BYTES + 1, "dance.gif");
  assert.equal(big.kind, "reject");
  assert.match(big.kind === "reject" ? big.message : "", /"dance\.gif" is too large.*15 MB/);
});

test("photos are decoded unless absurdly large", () => {
  assert.deepEqual(firstStep("image/jpeg", 20 * MB), { kind: "decode" });
  assert.deepEqual(firstStep("image/heic", 3 * MB), { kind: "decode" });
  assert.equal(firstStep("image/jpeg", MAX_SOURCE_BYTES + 1).kind, "reject");
});

test("needsReencode for big files, big dimensions and formats the vault does not keep", () => {
  assert.equal(needsReencode("image/jpeg", 20 * MB, 4000, 3000), true);
  assert.equal(needsReencode("image/jpeg", 1 * MB, 4000, 3000), true);
  assert.equal(needsReencode("image/png", RESIZE_ABOVE_BYTES + 1, 1000, 800), true);
  assert.equal(needsReencode("image/png", 1 * MB, 1920, 1080), false);
  assert.equal(needsReencode("image/webp", 1 * MB, 2560, 1440), false);
  assert.equal(needsReencode("image/heic", 1 * MB, 800, 600), true);
  assert.equal(needsReencode("image/gif", 14 * MB, 5000, 5000), false);
});

test("format choice: JPEG stays JPEG, transparency stays PNG, opaque tries PNG then JPEG", () => {
  assert.deepEqual(outputCandidates("image/jpeg", false), ["image/jpeg"]);
  assert.deepEqual(outputCandidates("image/png", true), ["image/png"]);
  assert.deepEqual(outputCandidates("image/png", false), ["image/png", "image/jpeg"]);
  assert.deepEqual(outputCandidates("image/heic", false), ["image/png", "image/jpeg"]);
  assert.equal(mayHaveAlpha("image/jpeg"), false);
  assert.equal(mayHaveAlpha("image/webp"), true);
});

test("a PNG candidate is accepted only when small enough, the last always", () => {
  assert.equal(acceptCandidate(1 * MB, false), true);
  assert.equal(acceptCandidate(RESIZE_ABOVE_BYTES + 1, false), false);
  assert.equal(acceptCandidate(RESIZE_ABOVE_BYTES + 1, true), true);
});

test("the stored file name matches the stored format", () => {
  assert.equal(outputFileName("IMG_0001.HEIC", "image/jpeg"), "IMG_0001.jpg");
  assert.equal(outputFileName("", "image/png"), "pasted-image.png");
  assert.equal(outputFileName("C:\\a\\shot.png", "image/png"), "shot.png");
  assert.equal(extensionFor("image/svg+xml"), "svg");
  assert.equal(extensionFor("image/x-icon"), "ico");
  assert.equal(extensionFor("image/weird+thing"), "png");
});
