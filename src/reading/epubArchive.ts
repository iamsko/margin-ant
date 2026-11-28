interface Member { method: number; compressed: number; size: number; offset: number; flags: number }
const decoder = new TextDecoder();
const LIMIT = 40 * 1024 * 1024;

export class EpubArchive {
  private items = new Map<string, Member>();
  constructor(private bytes: Uint8Array<ArrayBuffer>) {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22;
    for (; e >= Math.max(0, bytes.length - 65557); e--) {
      if (d.getUint32(e, true) === 0x06054b50 && e + 22 + d.getUint16(e + 20, true) === bytes.length) break;
    }
    if (e < 0 || d.getUint32(e, true) !== 0x06054b50) throw Error("This EPUB has an invalid ZIP directory.");
    let at = d.getUint32(e + 16, true);
    const count = d.getUint16(e + 10, true);
    for (let i = 0; i < count; i++) {
      if (at + 46 > e || d.getUint32(at, true) !== 0x02014b50) throw Error("This EPUB archive is incomplete.");
      const len = d.getUint16(at + 28, true);
      const path = decoder.decode(bytes.subarray(at + 46, at + 46 + len));
      this.items.set(path, { flags:d.getUint16(at + 8,true), method:d.getUint16(at + 10,true),
        compressed:d.getUint32(at + 20,true), size:d.getUint32(at + 24,true), offset:d.getUint32(at + 42,true) });
      at += 46 + len + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    }
  }
  async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const m = this.items.get(path);
    if (!m) throw Error("Missing EPUB resource: " + path);
    if (m.flags & 1) throw Error("This EPUB is encrypted.");
    if (m.size > LIMIT) throw Error("This EPUB resource is too large to display.");
    const d = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    const i = m.offset;
    if (i + 30 > this.bytes.length || d.getUint32(i,true) !== 0x04034b50) throw Error("Damaged EPUB resource.");
    const from = i + 30 + d.getUint16(i + 26,true) + d.getUint16(i + 28,true);
    if (from + m.compressed > this.bytes.length) throw Error("Incomplete EPUB resource.");
    const compressed = this.bytes.subarray(from, from + m.compressed);
    if (m.method === 0 && m.size === compressed.length) return compressed;
    if (m.method !== 8) throw Error("Unsupported EPUB compression.");
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const result = new Uint8Array(m.size);
    let size = 0;
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (size + value.length > m.size) throw Error("Invalid decompressed EPUB size.");
        result.set(value, size); size += value.length;
      }
      if (size !== m.size) throw Error("Incomplete compressed EPUB resource.");
      return result;
    } finally { await reader.cancel().catch(() => {}); }
  }
  async text(path: string) { return decoder.decode(await this.read(path)); }
  has(path: string) { return this.items.has(path); }
}

export function relativeResource(base: string, href: string): {path: string; anchor: string} | null {
  try {
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(href)) return null;
    const url = new URL(href, new URL(base, "https://book.invalid/"));
    if (url.origin !== "https://book.invalid") return null;
    return { path: decodeURIComponent(url.pathname.slice(1)), anchor: decodeURIComponent(url.hash.slice(1)) };
  } catch { return null; }
}
