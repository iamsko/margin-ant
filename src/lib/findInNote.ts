// Find & Replace inside one note: the pure parts (no editor, no React), so they can be tested.

export interface FindOptions {
  caseSensitive: boolean;
}

export interface FindRange {
  from: number;
  to: number;
}

/** One run of text in the document, with the document position of its first character. */
export interface TextBlock {
  text: string;
  start: number;
}

/** A piece of a block's inline content: text, or anything else that takes up `size` positions. */
export interface InlinePiece {
  text?: string;
  size: number;
}

/** Stands in for pictures, line breaks and other inline things, so they never match. */
export const OBJECT_CHAR = "￼";

/** Most matches shown at once; a one-letter search in a huge note stays quick. */
export const MAX_MATCHES = 5000;

/**
 * Lower-cases one UTF-16 unit at a time, keeping any unit whose lower case would change the
 * length (such as "İ"), so every offset in the folded string is the same offset in the original.
 */
export function foldCase(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const lower = ch.toLowerCase();
    out += lower.length === 1 ? lower : ch;
  }
  return out;
}

/** Every place `query` appears in `text`, left to right, never overlapping. */
export function findInText(text: string, query: string, options: FindOptions, limit = MAX_MATCHES): FindRange[] {
  if (!query) return [];
  const hay = options.caseSensitive ? text : foldCase(text);
  const needle = options.caseSensitive ? query : foldCase(query);
  const found: FindRange[] = [];
  let at = hay.indexOf(needle);
  while (at !== -1 && found.length < limit) {
    found.push({ from: at, to: at + needle.length });
    at = hay.indexOf(needle, at + needle.length);
  }
  return found;
}

/** Matches across many blocks, as document positions. A match never runs from one block into the next. */
export function findInBlocks(blocks: TextBlock[], query: string, options: FindOptions, limit = MAX_MATCHES): FindRange[] {
  const found: FindRange[] = [];
  for (const block of blocks) {
    if (found.length >= limit) break;
    for (const r of findInText(block.text, query, options, limit - found.length)) {
      found.push({ from: block.start + r.from, to: block.start + r.to });
    }
  }
  return found;
}

/** A block's searchable text: text as it is, anything else as placeholder characters of the same size. */
export function blockText(pieces: InlinePiece[]): string {
  let out = "";
  for (const piece of pieces) {
    out += piece.text !== undefined && piece.text.length === piece.size ? piece.text : OBJECT_CHAR.repeat(Math.max(0, piece.size));
  }
  return out;
}

/** The first match that starts at or after `pos`, wrapping to the first; -1 when there are none. */
export function matchIndexFrom(ranges: FindRange[], pos: number): number {
  if (ranges.length === 0) return -1;
  const i = ranges.findIndex(r => r.from >= pos);
  return i === -1 ? 0 : i;
}

/** Steps forwards (1) or backwards (-1) through `count` matches, wrapping at both ends. */
export function stepMatch(current: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir === 1 ? 0 : count - 1;
  return (current + dir + count) % count;
}

/** "3 of 12", or "No results" once something has been typed. */
export function matchLabel(current: number, total: number, query: string, limit = MAX_MATCHES): string {
  if (!query) return "";
  if (total === 0) return "No results";
  const of = total >= limit ? `${limit}+` : String(total);
  return `${current >= 0 ? current + 1 : 0} of ${of}`;
}

/** Replaces every match in plain text (the Markdown view). */
export function replaceAllInText(text: string, query: string, replacement: string, options: FindOptions): { text: string; count: number } {
  const ranges = findInText(text, query, options, Number.MAX_SAFE_INTEGER);
  if (ranges.length === 0) return { text, count: 0 };
  let out = "";
  let last = 0;
  for (const r of ranges) {
    out += text.slice(last, r.from) + replacement;
    last = r.to;
  }
  return { text: out + text.slice(last), count: ranges.length };
}
