// Voice typing: cutting speech at pauses, and what is done with each heard sentence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encode, RATE, Segmenter } from "../src/voice/segments.ts";
import { joinSpoken, readSpoken } from "../src/voice/spoken.ts";

const noise = (seconds: number, level: number) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.sin(i * 0.23) * level);
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));
/** Fed the way a microphone does: in small, uneven bites. */
function listen(sound: Float32Array, options = {}) {
  const s = new Segmenter(options), out: Float32Array[] = [];
  const add = (...pieces: { sound: Float32Array }[]) => out.push(...pieces.map((p) => p.sound));
  for (let i = 0; i < sound.length; i += 700) add(...s.push(sound.slice(i, i + 700)));
  const last = s.finish();
  if (last) add(last);
  return out;
}

test("a pause ends a piece, so words appear while the person keeps talking", () => {
  const pieces = listen(join(noise(1, 0.001), noise(2, 0.2), noise(1.2, 0.001), noise(1.5, 0.2), noise(1.2, 0.001)));
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0].length / RATE > 2 && pieces[0].length / RATE < 3.5);
});

test("a short breath between words does not cut the sentence", () => {
  assert.equal(listen(join(noise(0.5, 0.001), noise(1, 0.2), noise(0.3, 0.001), noise(1, 0.2), noise(1, 0.001))).length, 1);
});

test("silence, a steady fan and a knock are not sent", () => {
  assert.equal(listen(noise(5, 0.001)).length, 0);
  assert.equal(listen(join(noise(0.5, 0.001), noise(0.06, 0.5), noise(2, 0.001))).length, 0);
  // The fan is noticed once at most, then becomes part of the room.
  assert.ok(listen(noise(40, 0.007)).length <= 1);
});

test("the start of the first word is kept", () => {
  const [piece] = listen(join(noise(1, 0.001), noise(1, 0.2), noise(1, 0.001)));
  assert.ok(Math.abs(piece[0]) < 0.01, "starts with a little quiet");
});

/** A real-sounding voice: loud and soft parts, a few times a second. */
const voice = (seconds: number, level: number, hiss = 0) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) =>
  Math.sin(i * 0.23) * level * (0.15 + 0.85 * Math.abs(Math.sin((i / RATE) * 9))) + Math.sin(i * 1.7) * hiss * 1.4);

test("a soft voice far from the microphone is heard, in a quiet room and beside a fan", () => {
  for (const [level, hiss] of [[0.006, 0], [0.004, 0.0005], [0.02, 0.004]]) {
    const pieces = listen(join(voice(1, 0, hiss), voice(3, level, hiss), voice(1.2, 0, hiss)));
    assert.equal(pieces.length, 1, `voice ${level} over ${hiss}`);
    assert.ok(pieces[0].length / RATE > 3, "all of it");
  }
});

test("the bars move for a soft voice as well", () => {
  const s = new Segmenter();
  s.push(voice(1, 0.0));
  let most = 0;
  const sound = voice(3, 0.012);
  for (let i = 0; i < sound.length; i += 480) { s.push(sound.slice(i, i + 480)); most = Math.max(most, s.level); }
  assert.ok(most > 0.35, String(most));
});

test("the same words have the same number, so work done during a pause can be used", () => {
  const s = new Segmenter();
  s.push(join(noise(1, 0.001), noise(1, 0.2), noise(0.4, 0.001)));
  const early = s.current()!;
  assert.ok(s.quietFor >= 300);
  const [done] = s.push(noise(1, 0.001));
  assert.equal(done.said, early.said);
  s.push(join(noise(1, 0.2), noise(0.4, 0.001)));
  const first = s.current()!;
  s.push(noise(0.5, 0.2));
  assert.notEqual(s.current()!.said, first.said);
});

test("someone who never pauses still sees words", () => {
  const pieces = listen(voice(30, 0.2));
  assert.ok(pieces.length >= 2);
  const total = pieces.reduce((n, p) => n + p.length, 0) / RATE;
  assert.ok(total > 29.8, `nothing is lost between pieces (${total})`);
  assert.ok(pieces.every((p) => p.length / RATE <= 18.1));
});

test("words still being said when listening stops are kept", () => {
  assert.equal(listen(join(noise(0.5, 0.001), noise(1, 0.2))).length, 1);
});

test("sound is packed as 16-bit, and never wraps round when it is too loud", () => {
  const back = Buffer.from(encode(Float32Array.from([0, 0.5, 2, -2])), "base64");
  assert.deepEqual([0, 2, 4, 6].map((i) => back.readInt16LE(i)), [0, 16383, 32767, -32767]);
});

test("spoken commands act; the same words inside a sentence are written", () => {
  assert.deepEqual(readSpoken(" New line."), { do: "line" });
  assert.deepEqual(readSpoken("New paragraph"), { do: "paragraph" });
  assert.deepEqual(readSpoken("Scratch that."), { do: "undo" });
  assert.deepEqual(readSpoken("Stop listening."), { do: "stop" });
  assert.deepEqual(readSpoken("Start a new line of parts."), { do: "write", text: "Start a new line of parts." });
});

test("what a listener makes up from noise is not written", () => {
  assert.equal(readSpoken("Thank you.", 0.5).do, "nothing");
  assert.equal(readSpoken("[BLANK_AUDIO]").do, "nothing");
  assert.equal(readSpoken(" . ").do, "nothing");
  assert.equal(readSpoken("Thank you.", 1.4).do, "write");
});

test("a space goes between sentences, but not at the start of a line or after a bracket", () => {
  assert.equal(joinSpoken("Clean it.", "Then test."), " Then test.");
  assert.equal(joinSpoken("", "Then"), "Then");
  assert.equal(joinSpoken("word ", "Then"), "Then");
  assert.equal(joinSpoken("(", "see"), "see");
  assert.equal(joinSpoken("Then", "clean it.", "should read"), " clean it. ");
  assert.equal(joinSpoken("Then", "clean it.", ", ok"), " clean it.");
});
