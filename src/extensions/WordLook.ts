import { Mark } from "@tiptap/core";
import { wordAttributes, wordStyle, type WordLook as Look } from "../lib/textLook.ts";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    wordLook: {
      /** Changes the colour, size or font of the selected words. `null` puts one of them back to normal. */
      setWordLook: (change: Look) => ReturnType;
      clearWordLook: () => ReturnType;
    };
  }
}

/** Words with a colour, size or font of their own. Saved as <font data-look="" …> in both HTML and Markdown. */
export const WordLook = Mark.create({
  name: "wordLook",
  // Kept inside bold, links and highlights, so its colour wins over theirs.
  priority: 90,

  addAttributes() {
    const none = { default: null, rendered: false };
    return {
      colour: { ...none, parseHTML: (el: HTMLElement) => el.getAttribute("color") },
      size: { ...none, parseHTML: (el: HTMLElement) => Number(el.getAttribute("data-size")) || null },
      font: { ...none, parseHTML: (el: HTMLElement) => el.getAttribute("data-font") },
    };
  },

  parseHTML() {
    return [{ tag: "font[data-look]" }];
  },

  renderHTML({ mark }) {
    return ["font", { ...(wordAttributes(mark.attrs) ?? { "data-look": "" }), style: wordStyle(mark.attrs) || null }, 0];
  },

  addCommands() {
    return {
      setWordLook: (change) => ({ tr, state, dispatch }) => {
        const type = this.type;
        const merged = (attrs: Look | undefined) => {
          const next = { colour: null, size: null, font: null, ...attrs, ...change };
          return wordAttributes(next) ? type.create(next) : null;
        };
        if (!dispatch) return true;
        const { empty, $from } = tr.selection;
        if (empty) {
          // Nothing selected: the look applies to what is typed next.
          const waiting = tr.storedMarks ?? state.storedMarks ?? $from.marks();
          const mark = merged(waiting.find((m) => m.type === type)?.attrs);
          const others = waiting.filter((m) => m.type !== type);
          tr.setStoredMarks(mark ? mark.addToSet(others) : others);
          return true;
        }
        for (const range of tr.selection.ranges) {
          tr.doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos, parent) => {
            if (!node.isText || !parent?.type.allowsMarkType(type)) return;
            const from = Math.max(pos, range.$from.pos), to = Math.min(pos + node.nodeSize, range.$to.pos);
            const mark = merged(node.marks.find((m) => m.type === type)?.attrs);
            if (mark) tr.addMark(from, to, mark); else tr.removeMark(from, to, type);
          });
        }
        return true;
      },
      clearWordLook: () => ({ commands }) => commands.setWordLook({ colour: null, size: null, font: null }),
    };
  },
});
