// Words that are still being heard, shown at the cursor before they are written. They are not part of the note.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

const key = new PluginKey<string>("hearingText");

export function showHearing(view: EditorView, text: string) {
  if (key.getState(view.state) !== text) view.dispatch(view.state.tr.setMeta(key, text).setMeta("addToHistory", false));
}

export const HearingText = Extension.create({
  name: "hearingText",
  addProseMirrorPlugins: () => [new Plugin<string>({
    key,
    state: { init: () => "", apply: (tr, text) => (tr.getMeta(key) as string | undefined) ?? text },
    props: {
      decorations(state) {
        const text = key.getState(state), at = state.selection.to;
        if (!text || !state.doc.resolve(at).parent.isTextblock) return null;
        return DecorationSet.create(state.doc, [Decoration.widget(at, () => {
          const words = document.createElement("span");
          words.className = "voice-hearing";
          words.textContent = text;
          return words;
        }, { side: 1, key: `hearing ${text}`, ignoreSelection: true })]);
      },
    },
  })],
});
