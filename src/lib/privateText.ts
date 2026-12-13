// Private text: words the person marked as private stay readable in the note, but no AI or agent in the app
// may ever read them. In a note they are stored as <span data-private="true">…</span> (Markdown and HTML alike).
// Everything that hands note text to a model goes through redactPrivate first, so the model sees "[private]".
// When a model writes back, restorePrivate puts the real words back where it left each "[private]".
// Pure text logic, no screen code, so it can be tested.

/** What a model sees in place of private words. */
export const PRIVATE_TOKEN = "[private]";

const SPAN_TAG = /<(\/?)span\b[^>]*>/gi;
const PRIVATE_ATTR = /\sdata-private(?=[\s=>/]|$)/i;

/** Where each private span starts and ends ([start, end) in the text). An unclosed span runs to the end. */
function privateRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  let depth = 0;
  SPAN_TAG.lastIndex = 0;
  for (let m = SPAN_TAG.exec(text); m; m = SPAN_TAG.exec(text)) {
    const closing = m[1] === "/";
    if (start < 0) {
      if (!closing && PRIVATE_ATTR.test(m[0])) { start = m.index; depth = 1; }
      continue;
    }
    depth += closing ? -1 : 1;
    if (depth === 0) { out.push([start, m.index + m[0].length]); start = -1; }
  }
  // A cut-off or broken span hides everything after it: better too much than a leak.
  if (start >= 0) out.push([start, text.length]);
  return out;
}

/** True if the text holds any private words. */
export function hasPrivate(text: string): boolean {
  return privateRanges(text).length > 0;
}

/** The text with every private span replaced by "[private]". Safe to give to any model. */
export function redactPrivate(text: string): string {
  if (!text) return text;
  let out = "";
  let at = 0;
  for (const [s, e] of privateRanges(text)) { out += text.slice(at, s) + PRIVATE_TOKEN; at = e; }
  return out + text.slice(at);
}

/**
 * The redacted text plus, for each "[private]" in it (in order), what it stands for: the original private span,
 * or the literal words "[private]" if the note itself had them.
 */
export function splitPrivate(text: string): { text: string; slots: string[] } {
  const slots: string[] = [];
  let out = "";
  let at = 0;
  const plain = (chunk: string) => {
    const parts = chunk.split(PRIVATE_TOKEN);
    for (let i = 1; i < parts.length; i += 1) slots.push(PRIVATE_TOKEN);
    out += chunk;
  };
  for (const [s, e] of privateRanges(text)) {
    plain(text.slice(at, s));
    out += PRIVATE_TOKEN;
    slots.push(text.slice(s, e));
    at = e;
  }
  plain(text.slice(at));
  return { text: out, slots };
}

export type Restored = { ok: true; md: string } | { ok: false; why: string };

export const PRIVATE_REFUSAL =
  "This change would remove, add or move private text that the AI cannot see (it reads it as [private]), so it was not applied. Keep every [private] where it is, or change those parts yourself.";

/**
 * Puts the private words back into text a model wrote from a redacted view.
 * Each "[private]" in the model's text takes the next slot in order. If the count does not match,
 * a secret would be lost or misplaced, so the write is refused.
 */
export function restorePrivate(written: string, slots: string[]): Restored {
  if (!slots.some((s) => s !== PRIVATE_TOKEN)) return { ok: true, md: written };
  const parts = written.split(PRIVATE_TOKEN);
  if (parts.length - 1 !== slots.length) return { ok: false, why: PRIVATE_REFUSAL };
  let md = parts[0];
  for (let i = 0; i < slots.length; i += 1) md += slots[i] + parts[i + 1];
  return { ok: true, md };
}

/** A whole new text a model wrote to replace `before`: keeps before's private words, or refuses. */
export function keepPrivate(before: string, written: string): Restored {
  return restorePrivate(written, splitPrivate(before).slots);
}
