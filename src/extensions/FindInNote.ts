// Find & Replace highlights: every match gets a soft mark, the current one a stronger one.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  blockText,
  findInBlocks,
  matchIndexFrom,
  type FindRange,
  type InlinePiece,
  type TextBlock,
} from "../lib/findInNote";

export interface FindState {
  query: string;
  caseSensitive: boolean;
  ranges: FindRange[];
  current: number;
  decorations: DecorationSet;
}

export type FindAction =
  | { type: "search"; query: string; caseSensitive: boolean; from?: number }
  | { type: "go"; index: number }
  | { type: "clear" };

export const findKey = new PluginKey<FindState>("findInNote");

const EMPTY: FindState = { query: "", caseSensitive: false, ranges: [], current: -1, decorations: DecorationSet.empty };

export function docTextBlocks(doc: PMNode): TextBlock[] {
  const blocks: TextBlock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const pieces: InlinePiece[] = [];
    node.forEach(child => pieces.push(child.isText ? { text: child.text ?? "", size: child.nodeSize } : { size: child.nodeSize }));
    blocks.push({ text: blockText(pieces), start: pos + 1 });
    return false;
  });
  return blocks;
}

function decorate(doc: PMNode, ranges: FindRange[], current: number): DecorationSet {
  if (ranges.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    ranges.map((r, i) => Decoration.inline(r.from, r.to, { class: i === current ? "find-hit is-current" : "find-hit" })),
  );
}

function search(doc: PMNode, query: string, caseSensitive: boolean, from: number): FindState {
  if (!query) return { ...EMPTY, caseSensitive };
  const ranges = findInBlocks(docTextBlocks(doc), query, { caseSensitive });
  const current = matchIndexFrom(ranges, from);
  return { query, caseSensitive, ranges, current, decorations: decorate(doc, ranges, current) };
}

export function getFindState(state: EditorState): FindState {
  return findKey.getState(state) ?? EMPTY;
}

export function setFind(tr: Transaction, action: FindAction): Transaction {
  return tr.setMeta(findKey, action).setMeta("addToHistory", false);
}

export const FindInNote = Extension.create({
  name: "findInNote",
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => EMPTY,
          apply(tr, prev, _old, next) {
            const action = tr.getMeta(findKey) as FindAction | undefined;
            if (action?.type === "clear") return EMPTY;
            if (action?.type === "search") {
              return search(next.doc, action.query, action.caseSensitive, action.from ?? next.selection.from);
            }
            if (action?.type === "go") {
              const current = prev.ranges.length ? Math.max(0, Math.min(prev.ranges.length - 1, action.index)) : -1;
              return { ...prev, current, decorations: decorate(next.doc, prev.ranges, current) };
            }
            if (tr.docChanged && prev.query) {
              const at = prev.current >= 0 ? tr.mapping.map(prev.ranges[prev.current].from, -1) : next.selection.from;
              return search(next.doc, prev.query, prev.caseSensitive, at);
            }
            return prev;
          },
        },
        props: {
          decorations: state => getFindState(state).decorations,
        },
      }),
    ];
  },
});
