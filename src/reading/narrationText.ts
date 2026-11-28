import { rangeAt } from "./locations";
import { measureSpread } from "./printPagination";

export interface SpokenSentence { start: number; end: number; text: string }

type Segments = Iterable<{ segment: string; index: number }>;
type SentenceSegmenter = new (lang: string | undefined, options: { granularity: "sentence" }) => { segment: (text: string) => Segments };
const Segmenter = (Intl as typeof Intl & { Segmenter?: SentenceSegmenter }).Segmenter;
const blocks = "p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,pre,td,th,div,section";

export function readSentences(root: HTMLElement, language: string): SpokenSentence[] {
  let segmenter: InstanceType<SentenceSegmenter> | undefined;
  try { if (Segmenter) segmenter = new Segmenter(language || undefined, { granularity: "sentence" }); }
  catch { if (Segmenter) segmenter = new Segmenter(undefined, { granularity: "sentence" }); }
  const sentences: SpokenSentence[] = [];
  let offset = 0, blockStart = 0, buffer = "";
  let previous: Element | null = null;
  function flush() {
    if (!buffer.trim()) { buffer = ""; return; }
    const segments: Segments = segmenter ? segmenter.segment(buffer)
      : Array.from(buffer.matchAll(/[^.!?。！？]+[.!?。！？]*\s*|[.!?。！？]+/gu), match => ({ segment: match[0], index: match.index! }));
    for (const { segment, index } of segments) {
      const text = segment.trim();
      if (!text) continue;
      const start = blockStart + index + segment.length - segment.trimStart().length;
      sentences.push({ start, end: start + text.length, text: text.replace(/\s+/gu, " ") });
    }
    buffer = "";
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = (node as Text).data;
    const parent = node.parentElement;
    const block = parent?.closest(blocks) ?? root;
    const hidden = parent?.closest("script,style,[hidden],[aria-hidden=true],rt,rp");
    if (previous !== block || hidden) {
      flush();
      blockStart = offset;
    }
    offset += value.length;
    if (hidden) {
      previous = null; continue;
    }
    previous = block;
    buffer += value;
  }
  flush();
  return sentences;
}

export function selectedOffset(root: HTMLElement, collapse = false): number | undefined {
  const selection = window.getSelection();
  if (!selection?.rangeCount || (selection.isCollapsed && !collapse)) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
  const prior = range.cloneRange();
  prior.selectNodeContents(root);
  prior.setEnd(range.startContainer, range.startOffset);
  return prior.toString().length;
}

export function sentenceAt(sentences: SpokenSentence[], offset: number) {
  let low = 0, high = sentences.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (sentences[mid].end > offset) high = mid;
    else low = mid + 1;
  }
  return Math.min(low, sentences.length - 1);
}

export function visibleSentence(root: HTMLElement, stage: HTMLElement, sentences: SpokenSentence[]) {
  const box = stage.getBoundingClientRect();
  const text = root.getBoundingClientRect();
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  // Probe the visible column, including a wrapped line partway through a paragraph.
  const x = Math.max(box.left, text.left) + 8;
  for (let y = Math.max(box.top, text.top) + 10; y < box.bottom; y += 18) {
    const caret = doc.caretRangeFromPoint?.(x, y);
    if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE || !root.contains(caret.startContainer)) continue;
    const line = caret.getBoundingClientRect();
    if (line.bottom <= box.top || line.top >= box.bottom || line.right < box.left || line.left >= box.right) continue;
    const before = caret.cloneRange();
    before.selectNodeContents(root); before.setEnd(caret.startContainer, caret.startOffset);
    return sentenceAt(sentences, before.toString().length);
  }
  // Sparse PDF pages can have no text at the left edge.
  const index = sentences.findIndex(sentence => {
    const range = rangeAt(root, sentence.start, sentence.end);
    return range && Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0 &&
      rect.bottom > box.top && rect.top < box.bottom && rect.right > box.left && rect.left < box.right);
  });
  return Math.max(0, index);
}

// Keep each browser speech request short enough for engines with utterance limits.
// All chunks retain the same sentence range while spoken.
export function speechChunks(text: string): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > 220) {
    const slice = rest.slice(0, 220);
    const breaks = Array.from(slice.matchAll(/[,;:،؛—]\s+/gu));
    const punctuation = breaks[breaks.length - 1];
    const space = slice.lastIndexOf(" ");
    let cut = punctuation && punctuation.index! > 80 ? punctuation.index! + 1 : space > 0 ? space : 220;
    if (cut === 220 && /[\uD800-\uDBFF]/u.test(rest[219])) cut--;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** Keep the currently spoken clip on one printed leaf, even across a very long sentence. */
export function sentenceClips(root: HTMLElement, sentence: SpokenSentence): SpokenSentence[] {
  const source = rangeAt(root, sentence.start, sentence.end)?.toString() || sentence.text;
  const spread = measureSpread(root);
  const pitch = spread ? spread.stride / spread.columns : 0;
  const left = root.getBoundingClientRect().left;
  function leaf(at: number) {
    const rect = rangeAt(root, at, at + 1)?.getBoundingClientRect();
    return rect && pitch ? Math.floor((rect.left - left + .5) / pitch) : 0;
  }
  const result: SpokenSentence[] = [];
  let cursor = 0;
  for (const text of speechChunks(source)) {
    const offset = source.indexOf(text, cursor);
    const start = sentence.start + offset, end = start + text.length;
    cursor = offset + text.length;
    if (!spread || leaf(start) === leaf(end - 1)) {
      result.push({start, end, text: text.replace(/\s+/gu, " ")}); continue;
    }
    let groupStart = 0, lastLeaf = leaf(start);
    for (const word of text.matchAll(/\S+/gu)) {
      const pos = word.index!, nextLeaf = leaf(start + pos);
      if (nextLeaf === lastLeaf) continue;
      if (pos > groupStart) {
        const previous = text.slice(groupStart, pos).trimEnd();
        result.push({start: start + groupStart, end: start + groupStart + previous.length, text: previous.replace(/\s+/gu, " ")});
      }
      groupStart = pos; lastLeaf = nextLeaf;
    }
    result.push({start: start + groupStart, end, text: text.slice(groupStart).replace(/\s+/gu, " ")});
  }
  return result;
}
