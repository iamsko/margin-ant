// The thinking behind the time machine: what is new between two versions, and how times are named. No screen code.

/** As much of a ProseMirror node as is needed here. */
export interface DocNode {
  isTextblock: boolean;
  textContent: string;
  nodeSize: number;
  descendants: (visit: (node: DocNode, pos: number) => boolean | void) => void;
}

interface Block { text: string; from: number }
function blocks(doc: DocNode): Block[] {
  const out: Block[] = [];
  doc.descendants((node, pos) => { if (!node.isTextblock) return true; if (node.textContent.trim()) out.push({ text: node.textContent, from: pos + 1 }); return false; });
  return out;
}

/** Where `now` has words that `before` did not. A paragraph that only grew marks just the part that grew. */
export function addedRanges(before: DocNode, now: DocNode): [number, number][] {
  const old = blocks(before), left = new Map<string, number>();
  for (const b of old) left.set(b.text, (left.get(b.text) ?? 0) + 1);
  // Paragraphs that are the same in both are not news, wherever they stand.
  const changed = blocks(now).filter((b) => { const n = left.get(b.text) ?? 0; if (n) left.set(b.text, n - 1); return !n; });
  const spare = [...left].flatMap(([text, n]) => Array<string>(n).fill(text));
  const ranges: [number, number][] = [];
  for (const block of changed) {
    let best = -1, start = 0, end = 0;
    spare.forEach((text, i) => {
      const most = Math.min(text.length, block.text.length);
      let a = 0, z = 0;
      while (a < most && text[a] === block.text[a]) a++;
      while (z < most - a && text[text.length - 1 - z] === block.text[block.text.length - 1 - z]) z++;
      if (a + z > start + end) { best = i; start = a; end = z; }
    });
    // Too little in common: it is a new paragraph, not a changed one.
    if (best < 0 || start + end < Math.min(block.text.length, spare[best].length) * 0.4) { start = 0; end = 0; } else spare.splice(best, 1);
    if (block.text.length - end > start) ranges.push([block.from + start, block.from + block.text.length - end]);
  }
  return ranges;
}

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function timeLabel(stamp: string, now = new Date(), locale?: string) {
  const d = new Date(stamp), ago = Math.round((day(now) - day(d)) / 86_400_000);
  const name = ago === 0 ? "Today" : ago === 1 ? "Yesterday"
    : d.toLocaleDateString(locale, { weekday: ago < 7 ? "long" : undefined, day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
  return { day: name, time: d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) };
}

/** Where each new day starts on the line. Names are left out where they would touch. */
export function dayMarks(stamps: string[], locale?: string) {
  const out: { index: number; name: string; show: boolean }[] = [];
  let seen = NaN, named = -Infinity;
  const room = stamps.length / 7;
  stamps.forEach((s, index) => {
    const d = new Date(s);
    if (day(d) === seen) return;
    seen = day(d);
    const show = index - named >= room && stamps.length - index >= room / 2;
    if (show) named = index;
    out.push({ index, name: d.toLocaleDateString(locale, { day: "numeric", month: "short" }), show });
  });
  return out;
}
