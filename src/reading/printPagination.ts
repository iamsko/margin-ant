import type { Place } from "./locations";

export const printTurnEvent = "folio-printed-page";

export interface Spread {
  index: number;
  count: number;
  pages: number;
  columns: number;
  stride: number;
}

export function measureSpread(root: HTMLElement): Spread | null {
  if (root.dataset.edition !== "print" || !root.clientWidth) return null;
  const style = getComputedStyle(root);
  const columns = Number(style.columnCount) || 1;
  const gap = parseFloat(style.columnGap) || 0;
  const bounds = root.getBoundingClientRect();
  const stride = bounds.width + gap;
  // scrollWidth is rounded to CSS pixels; subpixel rounding must not create an empty page.
  let pages = Math.max(1, Math.ceil((root.scrollWidth + gap - 1) / (stride / columns)));
  // The CSS column box is always two pages wide, even when a short chapter only fills its first leaf.
  if (columns === 2 && pages === 2) {
    const range = document.createRange();
    range.selectNodeContents(root);
    const gutter = bounds.left + stride / 2 - 1;
    if (!Array.from(range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0 && rect.left >= gutter)) pages = 1;
  }
  const count = Math.ceil(pages / columns);
  const index = Math.min(count - 1, Math.max(0, Number(root.dataset.spread) || 0));
  return { index, count, pages, columns, stride };
}

export function turnToSpread(root: HTMLElement, next: number, measured = measureSpread(root)) {
  if (!measured) return false;
  const index = Math.min(measured.count - 1, Math.max(0, Math.floor(next)));
  const changed = Number(root.dataset.spread || 0) !== index;
  root.dataset.spread = String(index);
  root.style.setProperty("--printed-shift", `${-index * measured.stride}px`);
  if (changed) root.dispatchEvent(new Event(printTurnEvent, { bubbles: true }));
  return changed;
}

function showRect(root: HTMLElement, box: DOMRect, spread: Spread) {
  const left = box.left - root.getBoundingClientRect().left;
  turnToSpread(root, Math.floor((left + 0.5) / spread.stride), spread);
}

export function revealPrintedOffset(root: HTMLElement, offset: number) {
  const spread = measureSpread(root);
  if (!spread) return false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let position = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (offset < position + text.length) {
      const range = document.createRange();
      const local = Math.max(0, offset - position);
      range.setStart(text, local);
      range.setEnd(text, local + 1);
      const box = [...range.getClientRects()].find(rect => rect.height > 0);
      if (box) { showRect(root, box, spread); return true; }
    }
    position += text.length;
  }
  turnToSpread(root, spread.count - 1, spread);
  return true;
}

export function restorePrintedPlace(root: HTMLElement, place: Place) {
  const spread = measureSpread(root);
  if (!spread) return false;
  if (place.anchor) {
    const element = Array.from(root.querySelectorAll<HTMLElement>("[data-reader-anchor]")).find(el => el.dataset.readerAnchor === place.anchor);
    const rect = element && Array.from(element.getClientRects()).find(box => box.height > 0);
    if (rect) { showRect(root, rect, spread); return true; }
  }
  if (place.start !== undefined) return revealPrintedOffset(root, place.start);
  turnToSpread(root, Math.round(place.fraction * (spread.count - 1)), spread);
  return true;
}

function placeForLeaf(root: HTMLElement, section: number, leaf: number, spread: Spread): Place {
  const place: Place = { section, fraction: spread.pages > 1 ? leaf / (spread.pages - 1) : 0 };
  if (!leaf) return place;
  const pitch = spread.stride / spread.columns;
  const left = root.getBoundingClientRect().left + pitch * leaf - 1;
  const right = left + pitch;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    range.selectNodeContents(text);
    if (text.data.trim() && Array.from(range.getClientRects()).some(box => box.width > 0 && box.left >= left && box.left < right)) {
      // A paragraph can continue from the previous column; locate its first visible character.
      let lo = 0, hi = text.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        range.setStart(text, mid);
        range.setEnd(text, mid + 1);
        if (range.getBoundingClientRect().left >= left) hi = mid;
        else lo = mid + 1;
      }
      place.start = offset + lo;
      return place;
    }
    offset += text.length;
  }
  return place;
}

export function printedPlace(root: HTMLElement, section: number): Place | null {
  const spread = measureSpread(root);
  return spread ? placeForLeaf(root, section, spread.index * spread.columns, spread) : null;
}

export function printedLeaf(root: HTMLElement, section: number, index: number): { place: Place; text: string } {
  const spread = measureSpread(root);
  if (!spread) return { place: { section, fraction: 0 }, text: "" };
  const leaf = Math.max(0, Math.min(spread.pages - 1, index));
  const place = placeForLeaf(root, section, leaf, spread);
  const next = leaf + 1 < spread.pages ? placeForLeaf(root, section, leaf + 1, spread).start : undefined;
  const start = place.start ?? 0;
  const text = leaf > 0 && place.start === undefined ? "" : (root.textContent ?? "").slice(start, Math.min(next ?? Infinity, start + 420));
  return { place, text: text.replace(/\s+/g, " ").trim() };
}
