import test from "node:test";
import assert from "node:assert/strict";
import { AMBIENT_SOUNDS, DEFAULT_AMBIENT, clampVolume, nextAmbient, parseAmbient } from "../src/lib/ambienceModel.ts";

test("parseAmbient falls back on bad input", () => {
  assert.deepEqual(parseAmbient(null), DEFAULT_AMBIENT);
  assert.deepEqual(parseAmbient("{nope"), DEFAULT_AMBIENT);
  assert.equal(parseAmbient('{"sound":"lava","volume":5}').sound, DEFAULT_AMBIENT.sound);
  assert.equal(parseAmbient('{"sound":"fire","volume":5}').volume, 1);
});
test("clampVolume keeps 0..1", () => {
  assert.equal(clampVolume(-2), 0);
  assert.equal(clampVolume(0.456), 0.46);
  assert.equal(clampVolume("x"), DEFAULT_AMBIENT.volume);
});
test("nextAmbient wraps", () => {
  const last = AMBIENT_SOUNDS[AMBIENT_SOUNDS.length - 1].id;
  assert.equal(nextAmbient(last), AMBIENT_SOUNDS[0].id);
  assert.equal(nextAmbient(AMBIENT_SOUNDS[0].id, -1), last);
});
