// Finds a passage in the open note, scrolls to it, and makes it glow for a moment.
import { noteEditor } from "./clip";
const FLASH = "sidekick-flash";

function squash(text: string) { return text.replace(/\s+/g, " ").trim(); }

/** Where a passage is in the open note, or null when it can't be found (for example after editing). */
export function locatePassage(passage: string): Range | null {
  const root = noteEditor();
  const wanted = squash(passage).slice(0, 80);
  if (!root || !wanted) return null;

  // Join the note's text nodes into one string, remembering where each one starts.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const pieces: { node: Text; start: number }[] = [];
  let all = "";
  // Words inside one paragraph run together (bold or highlighted parts are separate text nodes);
  // a new paragraph, heading or list item starts after a space, as copied text does.
  const BLOCK = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, div";
  let lastBlock: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const block = n.parentElement?.closest(BLOCK) ?? null;
    if (lastBlock && block !== lastBlock) all += " ";
    lastBlock = block;
    pieces.push({ node: n as Text, start: all.length });
    all += n.textContent ?? "";
  }
  // Compare with spaces squashed, then map the match back to real positions.
  const map: number[] = [];
  let flat = "";
  for (let i = 0; i < all.length; i++) {
    const ch = /\s/.test(all[i]) ? " " : all[i];
    if (ch === " " && flat.endsWith(" ")) continue;
    flat += ch; map.push(i);
  }
  const at = flat.toLocaleLowerCase().indexOf(wanted.toLocaleLowerCase());
  if (at < 0) return null;
  const from = map[at], to = map[Math.min(map.length - 1, at + wanted.length - 1)] + 1;
  const locate = (offset: number) => {
    let p = pieces[0];
    for (const piece of pieces) { if (piece.start <= offset) p = piece; else break; }
    return { node: p.node, offset: Math.min(p.node.length, offset - p.start) };
  };
  const a = locate(from), b = locate(to);
  const range = document.createRange();
  range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
  return range;
}

/** Scrolls to a passage in the note and makes it glow for a moment. Returns true when found. */
export function findInNote(passage: string): boolean {
  const range = locatePassage(passage);
  if (!range) return false;
  (range.startContainer.parentElement ?? noteEditor())?.scrollIntoView({ block: "center", behavior: "smooth" });

  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const HighlightCtor = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (registry && HighlightCtor) {
    registry.set(FLASH, new HighlightCtor(range));
    window.setTimeout(() => registry.delete(FLASH), 2400);
  }
  return true;
}
