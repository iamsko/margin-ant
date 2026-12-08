// Phone access locks: a key sealed for one phone opens only on that phone, and the overview
// opens only with that key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeDataKey, open, openWrap, pairingCode, passwordStrength, seal, sealFor, signedText, type PublicKey } from "../src/phone/phoneCrypto.ts";

const subtle = globalThis.crypto.subtle;
async function phone() {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const j = await subtle.exportKey("jwk", pair.publicKey);
  return { pair, pub: { kty: "EC", crv: "P-256", x: j.x!, y: j.y! } as PublicKey };
}

test("a key sealed for one phone opens there and nowhere else", async () => {
  const mine = await phone(), other = await phone();
  const { raw, keyId } = makeDataKey();
  const wrap = await sealFor(mine.pub, raw, keyId);
  const key = await openWrap(wrap, mine.pair.privateKey);
  const sealed = await seal(raw, keyId, JSON.stringify({ hello: "calendar" }));
  assert.equal(JSON.parse(await open(sealed, key)).hello, "calendar");
  await assert.rejects(openWrap(wrap, other.pair.privateKey));
  // A changed byte is noticed.
  await assert.rejects(open({ ...sealed, ct: sealed.ct.replace(/^./, c => (c === "A" ? "B" : "A")) }, key));
  // The overview is tied to its key's name, so an old one cannot be swapped in under a new name.
  await assert.rejects(open({ ...sealed, keyId: "other" }, key));
});

test("codes and signed text match what the website works out", async () => {
  // Same inputs as the website's tests use for lib/viewer.js.
  const pub: PublicKey = { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "B".repeat(43) };
  const code = await pairingCode(pub);
  assert.match(code, /^\d{6}$/);
  assert.equal(code, await pairingCode({ ...pub }));
  assert.equal(await signedText("get", "/api/v/devices", 1, "n", ""), "GET\n/api/v/devices\n1\nn\n47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
});

test("short or repetitive passwords score low", () => {
  assert.ok(passwordStrength("password") < 50);
  assert.ok(passwordStrength("aaaaaaaaaaaaaaaaaaaa") < 30);
  assert.ok(passwordStrength("violet-anchor-73-Quiet-harbor!") >= 100);
});
