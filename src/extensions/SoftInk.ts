// Soft ink: letters you type fade in for a moment, like ink settling on paper. Only real typing is
// marked; pastes, undo, loading a note and IME composition appear at once.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { addInk, mapInk, nextPrune, pruneInk, type FreshInk } from "../lib/softInk";

interface InkState { list: FreshInk[]; seq: number }
const key = new PluginKey<InkState>("softInk");

function typedRanges(tr: Transaction): [number, number][] {
  const ranges: [number, number][] = [];
  tr.mapping.maps.forEach((stepMap, i) => {
    const rest = tr.mapping.slice(i + 1);
    stepMap.forEach((_a, _b, start, end) => {
      if (end > start) ranges.push([rest.map(start, 1), rest.map(end, -1)]);
    });
  });
  return ranges;
}

function isTyping(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  if (tr.getMeta("composition") !== undefined) return false;
  if (tr.getMeta("uiEvent")) return false;              // paste, drop, cut
  if (tr.getMeta("addToHistory") === false) return false; // programmatic content
  if (tr.getMeta("history$")) return false;              // undo and redo
  if (tr.getMeta("preventUpdate")) return false;
  return true;
}

export const SoftInk = Extension.create({
  name: "softInk",
  addProseMirrorPlugins() {
    return [
      new Plugin<InkState>({
        key,
        state: {
          init: () => ({ list: [], seq: 1 }),
          apply(tr, prev) {
            let list = tr.docChanged ? mapInk(prev.list, (p, a) => tr.mapping.map(p, a)) : prev.list;
            let seq = prev.seq;
            const now = Date.now();
            if (tr.getMeta(key) === "prune") list = pruneInk(list, now);
            if (isTyping(tr)) {
              const ranges = typedRanges(tr);
              list = addInk(list, ranges, now, seq);
              seq += ranges.length;
            }
            return list === prev.list && seq === prev.seq ? prev : { list, seq };
          },
        },
        props: {
          decorations(state) {
            const s = key.getState(state);
            if (!s || !s.list.length) return null;
            const max = state.doc.content.size;
            return DecorationSet.create(
              state.doc,
              s.list
                .filter(f => f.to <= max)
                .map(f => Decoration.inline(f.from, f.to, { class: "ink-fresh", "data-ink": String(f.id) })),
            );
          },
        },
        view() {
          let timer: number | undefined;
          return {
            update(view) {
              const s = key.getState(view.state);
              if (!s || timer !== undefined) return;
              const wait = nextPrune(s.list, Date.now());
              if (wait < 0) return;
              timer = window.setTimeout(() => {
                timer = undefined;
                if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, "prune").setMeta("addToHistory", false));
              }, wait + 16);
            },
            destroy() { if (timer !== undefined) window.clearTimeout(timer); },
          };
        },
      }),
    ];
  },
});
