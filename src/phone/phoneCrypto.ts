// The locks behind phone access, kept free of the app so they can be tested on their own.
// Must match the website's lib/viewer.js (signatures, codes) and assets/js/viewer.js (sealing).
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

export const b64u = {
  to(buf: ArrayBuffer | Uint8Array): string {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  from(s: string): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  },
};
export const randomId = (bytes = 16) => b64u.to(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

export type PublicKey = { kty: "EC"; crv: "P-256"; x: string; y: string };
export type Wrap = { epk: PublicKey; salt: string; iv: string; ct: string; keyId: string };
export type Sealed = { iv: string; ct: string; keyId: string };

const pickPublic = (j: JsonWebKey): PublicKey => ({ kty: "EC", crv: "P-256", x: j.x!, y: j.y! });

/** The six-digit code a phone shows. The app works it out from the phone's key, so a server cannot swap keys unnoticed. */
export async function pairingCode(pub: PublicKey): Promise<string> {
  const digest = new DataView(await subtle.digest("SHA-256", enc.encode(`marginant-pair-v1.${pub.x}.${pub.y}`)));
  return String(digest.getUint32(0) % 1_000_000).padStart(6, "0");
}

export async function signedText(method: string, path: string, ts: number, nonce: string, body: string): Promise<string> {
  const hash = b64u.to(await subtle.digest("SHA-256", enc.encode(body)));
  return `${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${hash}`;
}

/** This computer's signing key. The private half cannot be read out, even by the app. */
export async function makeOwnerKey(): Promise<{ pair: CryptoKeyPair; pub: PublicKey }> {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  return { pair, pub: pickPublic(await subtle.exportKey("jwk", pair.publicKey)) };
}
export async function sign(privateKey: CryptoKey, text: string): Promise<string> {
  return b64u.to(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, enc.encode(text)));
}

/** A fresh key for scrambling the overview. */
export function makeDataKey(): { raw: Uint8Array<ArrayBuffer>; keyId: string } {
  return { raw: globalThis.crypto.getRandomValues(new Uint8Array(32)), keyId: randomId(9) };
}

/** Seals the data key so only the phone holding `phone`'s private half can open it. */
export async function sealFor(phone: PublicKey, raw: Uint8Array<ArrayBuffer>, keyId: string): Promise<Wrap> {
  const eph = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const them = await subtle.importKey("jwk", phone, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await subtle.deriveBits({ name: "ECDH", public: them }, eph.privateKey, 256);
  const base = await subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode("marginant viewer key v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`key:${keyId}`) }, key, raw);
  return { epk: pickPublic(await subtle.exportKey("jwk", eph.publicKey)), salt: b64u.to(salt), iv: b64u.to(iv), ct: b64u.to(ct), keyId };
}

/** Opens a sealed data key with the phone's private key: what the phone page does. */
export async function openWrap(wrap: Wrap, privateKey: CryptoKey): Promise<CryptoKey> {
  const epk = await subtle.importKey("jwk", wrap.epk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await subtle.deriveBits({ name: "ECDH", public: epk }, privateKey, 256);
  const base = await subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: b64u.from(wrap.salt), info: enc.encode("marginant viewer key v1") }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const raw = await subtle.decrypt({ name: "AES-GCM", iv: b64u.from(wrap.iv), additionalData: enc.encode(`key:${wrap.keyId}`) }, key, b64u.from(wrap.ct));
  return subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
}

export async function seal(raw: Uint8Array<ArrayBuffer>, keyId: string, text: string): Promise<Sealed> {
  const key = await subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`snapshot:${keyId}`) }, key, enc.encode(text));
  return { iv: b64u.to(iv), ct: b64u.to(ct), keyId };
}
export async function open(sealed: Sealed, key: CryptoKey): Promise<string> {
  const plain = await subtle.decrypt({ name: "AES-GCM", iv: b64u.from(sealed.iv), additionalData: enc.encode(`snapshot:${sealed.keyId}`) }, key, b64u.from(sealed.ct));
  return new TextDecoder().decode(plain);
}

/** A rough count of how hard a password is to guess, in bits. */
export function passwordStrength(p: string): number {
  if (!p) return 0;
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/\d/.test(p)) pool += 10;
  if (/[^a-zA-Z\d]/.test(p)) pool += 33;
  const unique = new Set(p).size;
  return Math.round(Math.min(p.length, unique * 2) * Math.log2(Math.max(pool, 2)));
}
