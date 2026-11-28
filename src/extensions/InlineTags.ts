import { Extension } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { tagRanges, type TagRange } from "../lib/tags";

export function richTagRanges(doc: ProseNode): TagRange[] {
  const found: TagRange[] = [];
  doc.descendants((block, pos) => {
    if (block.type.spec.code) return false;
    if (!block.isTextblock) return true;
    let text = "";
    block.forEach((child) => {
      if (child.isText && !child.marks.some(m => m.type.spec.code)) text += child.text;
      else if (child.type.name === "hardBreak") text += "\n";
      else text += "\u0000".repeat(child.nodeSize);
    });
    for (const hit of tagRanges(text)) found.push({ tag: hit.tag, from: pos + 1 + hit.from, to: pos + 1 + hit.to });
    return false;
  });
  return found;
}

const key = new PluginKey<DecorationSet>("folio-inline-tags");
const decorate = (doc: ProseNode) => DecorationSet.create(doc,
  richTagRanges(doc).map(hit => Decoration.inline(hit.from, hit.to, { class: "folio-inline-tag" }))
);

export const InlineTags = Extension.create({
  name: "folioInlineTags",
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: {
        init: (_, state) => decorate(state.doc),
        apply: (transaction, previous) => transaction.docChanged ? decorate(transaction.doc) : previous,
      },
      props: { decorations: state => key.getState(state) },
    })];
  },
});
