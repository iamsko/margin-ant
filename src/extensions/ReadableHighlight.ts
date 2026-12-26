import Highlight from "@tiptap/extension-highlight";
import { highlightStyle } from "../lib/highlight";
import { penOf, penStyle, wantPen } from "../lib/pens";

/** Highlight with a pen and a colour. The words on it keep a colour that reads, so themes cannot hide them. */
export const ReadableHighlight = Highlight.extend({
  // Outside bold, italic and links: a stroke then runs on through a bold word instead of starting again.
  priority: 1100,
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-color") || element.style.backgroundColor || null,
        renderHTML: () => ({}),
      },
      pen: {
        default: null,
        parseHTML: (element: HTMLElement) => { const pen = penOf(element.getAttribute("data-pen")); return pen === "marker" ? null : pen; },
        renderHTML: (attributes: { color?: string | null; pen?: string | null }) => {
          const { color } = attributes, pen = penOf(attributes.pen);
          if (!color) return {};
          if (pen === "marker") return { "data-color": color, style: highlightStyle(color) };
          wantPen(pen, color);
          return { "data-color": color, "data-pen": pen, style: penStyle(pen, color) };
        },
      },
    };
  },
});
