// Marks the words that are new in the version the time machine shows. Only on that page, never in the note.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

const key = new PluginKey<DecorationSet>("showAdded");

export const showAdded = (view: EditorView, ranges: [number, number][]) => view.dispatch(view.state.tr.setMeta(key, ranges).setMeta("addToHistory", false));

export const ShowAdded = Extension.create({
  name: "showAdded",
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, kept) {
        const ranges = tr.getMeta(key) as [number, number][] | undefined;
        if (ranges) return DecorationSet.create(tr.doc, ranges.map(([from, to]) => Decoration.inline(from, to, { class: "tm-added" })));
        return tr.docChanged ? DecorationSet.empty : kept;
      },
    },
    props: { decorations: (state) => key.getState(state) },
  })],
});
