// The desk lamp: reading its settings back, and when it is lit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LAMP, isLampTime, lampOn, msUntilNextChange, parseLamp, toggleLamp, withoutHold, type LampSettings } from "../src/lib/deskLampModel.ts";

const at = (h: number, m = 0, s = 0) => new Date(2026, 0, 15, h, m, s, 0);
const auto = (from: number, to: number): LampSettings => ({ ...DEFAULT_LAMP, mode: "auto", from, to });
const HOUR = 3_600_000;

test("nothing saved or garbage gives the default", () => {
  assert.deepEqual(parseLamp(null), DEFAULT_LAMP);
  assert.deepEqual(parseLamp(""), DEFAULT_LAMP);
  assert.deepEqual(parseLamp("{not json"), DEFAULT_LAMP);
  assert.deepEqual(parseLamp("[1,2]"), DEFAULT_LAMP);
  assert.deepEqual(parseLamp("null"), DEFAULT_LAMP);
  assert.deepEqual(parseLamp('"on"'), DEFAULT_LAMP);
  assert.deepEqual(parseLamp('{"mode":"bright","strength":"x","from":null,"to":"7"}'), DEFAULT_LAMP);
});

test("a saved lamp is clamped and rounded", () => {
  assert.deepEqual(parseLamp('{"mode":"on","strength":0.456,"from":21,"to":5}'), { mode: "on", strength: 0.46, from: 21, to: 5 });
  assert.deepEqual(parseLamp('{"mode":"off","strength":3,"from":-4,"to":99}'), { mode: "off", strength: 1, from: 0, to: 23 });
  assert.equal(parseLamp('{"strength":-1}').strength, 0);
  assert.equal(parseLamp('{"from":20.7}').from, 20);
});

test("a window past midnight: 19:00 on, 05:59 on, 06:00 off", () => {
  const s = auto(19, 6);
  assert.equal(isLampTime(at(18, 59), s), false);
  assert.equal(isLampTime(at(19, 0), s), true);
  assert.equal(isLampTime(at(23, 59), s), true);
  assert.equal(isLampTime(at(0, 0), s), true);
  assert.equal(isLampTime(at(5, 59), s), true);
  assert.equal(isLampTime(at(6, 0), s), false);
  assert.equal(isLampTime(at(12, 0), s), false);
});

test("a window inside one day", () => {
  const s = auto(9, 17);
  assert.equal(isLampTime(at(8, 59), s), false);
  assert.equal(isLampTime(at(9, 0), s), true);
  assert.equal(isLampTime(at(16, 59), s), true);
  assert.equal(isLampTime(at(17, 0), s), false);
});

test("the same hour twice never lights the lamp in auto", () => {
  const s = auto(8, 8);
  for (let h = 0; h < 24; h++) assert.equal(lampOn(at(h), s), false);
  assert.equal(msUntilNextChange(at(8), s), Infinity);
  assert.equal(lampOn(at(8), { ...s, mode: "on" }), true);
});

test("on and off ignore the clock", () => {
  const on = { ...DEFAULT_LAMP, mode: "on" as const }, off = { ...DEFAULT_LAMP, mode: "off" as const };
  for (const h of [0, 6, 12, 19, 23]) {
    assert.equal(lampOn(at(h), on), true);
    assert.equal(lampOn(at(h), off), false);
    assert.equal(lampOn(at(h), DEFAULT_LAMP), isLampTime(at(h), DEFAULT_LAMP));
  }
  assert.equal(msUntilNextChange(at(12), on), Infinity);
  assert.equal(msUntilNextChange(at(12), off), Infinity);
});

test("the next change is at the top of the right hour", () => {
  const s = auto(19, 6);
  assert.equal(msUntilNextChange(at(18, 30), s), 30 * 60_000);
  assert.equal(msUntilNextChange(at(12, 0), s), 7 * HOUR);
  assert.equal(msUntilNextChange(at(19, 0), s), 11 * HOUR);
  assert.equal(msUntilNextChange(at(23, 0), s), 7 * HOUR);
  assert.equal(msUntilNextChange(at(5, 59, 59), s), 1000);
  assert.equal(msUntilNextChange(at(6, 0), s), 13 * HOUR);
  const day = auto(9, 17);
  assert.equal(msUntilNextChange(at(17, 0), day), 16 * HOUR);
  assert.equal(msUntilNextChange(at(10, 15), day), 6 * HOUR + 45 * 60_000);
});

test("after the next change, the lamp has really flipped", () => {
  const s = auto(19, 6);
  for (const d of [at(3, 17), at(6, 0), at(14, 42), at(18, 59, 59), at(19, 0), at(22, 5)]) {
    const next = new Date(d.getTime() + msUntilNextChange(d, s));
    assert.notEqual(lampOn(next, s), lampOn(d, s));
    assert.equal(next.getMinutes(), 0);
    assert.equal(next.getSeconds(), 0);
  }
});

test("a saved hold is read back only when it is well formed", () => {
  assert.deepEqual(parseLamp('{"mode":"auto","hold":{"on":false,"until":123}}').hold, { on: false, until: 123 });
  for (const bad of ['"x"', "null", '{"on":"yes","until":1}', '{"on":true}', '{"on":true,"until":"5"}']) {
    assert.equal("hold" in parseLamp(`{"mode":"auto","hold":${bad}}`), false);
  }
});

test("in auto, the switch only overrides the clock until the next auto change", () => {
  const s = auto(19, 6);
  const off = toggleLamp(at(22), s); // lit at 22:00, pulled off
  assert.equal(off.mode, "auto");
  assert.deepEqual(off.hold, { on: false, until: new Date(2026, 0, 16, 6, 0).getTime() });
  assert.equal(lampOn(at(23, 30), off), false);
  assert.equal(msUntilNextChange(at(23), off), 7 * HOUR);
  const next = new Date(2026, 0, 16, 6, 0);
  assert.equal(next.getTime(), off.hold!.until);
  assert.equal(lampOn(next, off), false); // morning: auto shows dark anyway
  assert.equal(lampOn(new Date(2026, 0, 16, 19, 0), off), true); // and lights again the next evening
});

test("in auto, a pull at noon lights the lamp until dusk", () => {
  const s = auto(19, 6);
  const lit = toggleLamp(at(12), s);
  assert.equal(lampOn(at(12), lit), true);
  assert.equal(lampOn(at(18, 59), lit), true);
  assert.equal(lit.hold!.until, at(19).getTime());
  assert.equal(lampOn(at(19), lit), true);
  assert.equal(lampOn(new Date(2026, 0, 16, 6, 0), lit), false);
});

test("switching back to what auto shows clears the hold", () => {
  const s = auto(19, 6);
  const off = toggleLamp(at(22), s);
  const back = toggleLamp(at(22, 10), off);
  assert.equal("hold" in back, false);
  assert.equal(lampOn(at(22, 10), back), true);
});

test("an expired hold is ignored", () => {
  const s: LampSettings = { ...auto(19, 6), hold: { on: false, until: at(6).getTime() } };
  assert.equal(lampOn(at(20), s), true);
  assert.equal(msUntilNextChange(at(20), s), 10 * HOUR);
  assert.equal(lampOn(at(5), s), false); // still held
  const pulled = toggleLamp(at(20), s); // the old hold does not count; lit, so it goes dark
  assert.equal(lampOn(at(20), pulled), false);
});

test("a hold when auto never changes lasts a day", () => {
  const s = auto(8, 8);
  const lit = toggleLamp(at(12), s);
  assert.equal(lampOn(at(12), lit), true);
  assert.equal(lit.hold!.until, at(12).getTime() + 24 * HOUR);
});

test("on and off stay sticky: the switch flips between them and drops any hold", () => {
  const on: LampSettings = { ...DEFAULT_LAMP, mode: "on", hold: { on: false, until: Infinity } };
  assert.equal(lampOn(at(12), on), true); // a hold only counts in auto
  const off = toggleLamp(at(12), on);
  assert.deepEqual(off, { ...withoutHold(on), mode: "off" });
  assert.equal(toggleLamp(at(22), off).mode, "on");
});
