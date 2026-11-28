import type { Book } from "./books";
import { getPdfSearchText } from "./pdfEngine";
import type { ReflowDocument } from "./reflow";

export interface SearchText { text: string; breaks?: Set<number>; scanned: boolean }
export interface TextHit { start: number; end: number }
export interface SearchGroup { section: number; source: SearchText; hits: TextHit[] }

export async function loadBookText(book: Book, section: number, reflow: ReflowDocument | null): Promise<SearchText> {
  if (book.format === "pdf") return getPdfSearchText(book, section);
  if (!reflow) throw Error("The book is still opening.");
  const page = await reflow.load(section, {textOnly: true});
  try {
    const template = document.createElement("template");
    template.innerHTML = page.html;
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const pieces: string[] = [], breaks = new Set<number>();
    const blocks = "p,div,section,article,aside,h1,h2,h3,h4,h5,h6,blockquote,li,dt,dd,tr,td,th,pre,figure,figcaption";
    let previousBlock: Element | null = null;
    let length = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if ((node as Element).tagName === "BR") breaks.add(length);
      } else {
        const block = node.parentElement?.closest(blocks) ?? null;
        if (block !== previousBlock) breaks.add(length);
        previousBlock = block;
        const value = node.nodeValue ?? "";
        pieces.push(value); length += value.length;
      }
    }
    return {text: pieces.join(""), breaks, scanned: false};
  } finally { page.release(); }
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export const searchPhrase = (text: string) => fold(text).replace(/\s+/gu, " ").trim();
const searchIndexes = new WeakMap<SearchText, {haystack: string; offsets: Uint32Array}>();

/** Map folded UTF-16 offsets back to the rendered text, including skipped accents and synthetic block spaces. */
function indexText(source: SearchText) {
  const chunks: string[] = [], offsets: number[] = [];
  let raw = 0, space = true;
  function append(value: string, at: number) {
    if (/\s/u.test(value)) {
      if (!space) { chunks.push(" "); offsets.push(at); }
      space = true;
    } else if (value) {
      chunks.push(value);
      for (let j = 0; j < value.length; j++) offsets.push(at);
      space = false;
    }
  }
  for (const char of source.text) {
    if (source.breaks?.has(raw)) append(" ", raw);
    append(char.charCodeAt(0) < 128 ? char.toLowerCase() : fold(char), raw);
    raw += char.length;
  }
  const index = {haystack: chunks.join(""), offsets: Uint32Array.from(offsets)};
  searchIndexes.set(source, index);
  return index;
}

export function matchBookText(source: SearchText, needle: string): TextHit[] {
  if (!needle || !source.text) return [];
  const {haystack, offsets} = searchIndexes.get(source) ?? indexText(source);
  const hits: TextHit[] = [];
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) {
    const last = offsets[i + needle.length - 1];
    let end = last + (source.text.codePointAt(last)! > 0xffff ? 2 : 1);
    while (end < source.text.length && /\p{M}/u.test(source.text[end])) end++;
    hits.push({ start: offsets[i], end });
  }
  return hits;
}

export function hitExcerpt(source: SearchText, hit: TextHit) {
  const slice = (from: number, to: number) => {
    let text = "";
    for (let i = from; i < to; i++) text += (i > from && source.breaks?.has(i) ? " " : "") + source.text[i];
    return text.replace(/\s+/gu, " ");
  };
  let start = Math.max(0, hit.start - 40), end = Math.min(source.text.length, hit.end + 60);
  if (start > 0 && /[\uDC00-\uDFFF]/u.test(source.text[start])) start--;
  if (end < source.text.length && /[\uDC00-\uDFFF]/u.test(source.text[end])) end++;
  const before = slice(start, hit.start), after = slice(hit.end, end);
  return {before: (start ? "…" : "") + before + (before && source.breaks?.has(hit.start) ? " " : ""),
    match: slice(hit.start, hit.end), after: (after && source.breaks?.has(hit.end) ? " " : "") + after + (end < source.text.length ? "…" : "")};
}
