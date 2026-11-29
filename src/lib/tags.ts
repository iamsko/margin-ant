import { maskMarkdown } from "./markdownMask.ts";

// Tag paths are case-insensitive. Digits are allowed, but a bare number is not a tag.
const pathPattern = /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]*(?:\/[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]*)*$/u;
export function normalizeTag(value: string): string {
  return value.trim().replace(/^#/, "").normalize("NFC").toLowerCase().normalize("NFC");
}
export function isValidTag(value: string): boolean {
  const tag = normalizeTag(value);
  return pathPattern.test(tag) && /[\p{L}_-]/u.test(tag);
}

export function storedTags(json?: string | null): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? [...new Set(value.filter((t): t is string => typeof t === "string").map(normalizeTag).filter(Boolean))] : [];
  } catch { return []; }
}

export interface TagRange { tag: string; from: number; to: number }

export function tagRanges(source: string, markdown = true): TagRange[] {
  const text = markdown ? maskMarkdown(source) : source;
  const results: TagRange[] = [];
  // Slash is deliberately excluded from the trailing boundary. An incomplete
  // or malformed path must never silently become a different shorter tag.
  const pattern = /(?:^|[\s(\[{"'“‘>*=~|,;:，、；：])#([\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*)(?![\p{L}\p{M}\p{N}_\/-])/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[1];
    if (!isValidTag(raw)) continue;
    const to = match.index + match[0].length;
    results.push({ tag: normalizeTag(raw), from: to - raw.length - 1, to });
  }
  return results;
}

export function extractTags(source: string): string[] {
  return [...new Set(tagRanges(source).map(hit => hit.tag))];
}

// Untagging leaves words, punctuation, links and code exactly as written.
export function removeTagMarkers(source: string, tag: string): string {
  const hits = tagRanges(source).filter(hit => hit.tag === tag);
  let next = source;
  for (const hit of hits.reverse()) next = next.slice(0, hit.from) + next.slice(hit.from + 1);
  return next;
}
