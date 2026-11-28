import { maskMarkdown } from "./markdownMask";

/** A caret removes the enclosing mark. A selection clears only the covered text. */
export function clearMarkdownHighlight(source: string, start: number, end: number) {
  const masked = maskMarkdown(source, true);
  const marks = /==([^=\n]+?)==|(<mark\b[^>]*>)([\s\S]*?)<\/mark\s*>/gi;
  const edits: { from: number; to: number; insert: string }[] = [];
  const caret = start === end;
  for (const match of masked.matchAll(marks)) {
    const first = match.index;
    const last = first + match[0].length;
    const innerStart = first + (match[2]?.length ?? 2);
    const innerEnd = innerStart + (match[1] ?? match[3]).length;
    if (caret ? start < first || start >= last : end <= innerStart || start >= innerEnd) continue;
    if (caret || start <= innerStart) {
      edits.push({ from: first, to: innerStart, insert: "" });
    } else {
      edits.push({ from: start, to: start, insert: source.slice(innerEnd, last) });
    }
    if (caret || end >= innerEnd) {
      edits.push({ from: innerEnd, to: last, insert: "" });
    } else {
      edits.push({ from: end, to: end, insert: source.slice(first, innerStart) });
    }
  }
  if (!edits.length) return null;
  function adjust(offset: number, afterInsertion: boolean) {
    let mapped = offset;
    for (const edit of edits) {
      if (edit.from > offset) break;
      if (offset > edit.from || afterInsertion) mapped += edit.insert.length;
      mapped -= Math.min(offset, edit.to) - edit.from;
    }
    return mapped;
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const edit of edits) {
    parts.push(source.slice(cursor, edit.from), edit.insert);
    cursor = edit.to;
  }
  parts.push(source.slice(cursor));
  return { text: parts.join(""), start: adjust(start, true), end: adjust(end, false) };
}
