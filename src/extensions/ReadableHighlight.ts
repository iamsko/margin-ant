import Highlight from "@tiptap/extension-highlight";
import { highlightStyle } from "../lib/highlight";

/** Highlight whose text colour suits its background, so themes cannot hide the words. */
export const ReadableHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-color") || element.style.backgroundColor || null,
        renderHTML: (attributes: { color?: string | null }) =>
          attributes.color ? { "data-color": attributes.color, style: highlightStyle(attributes.color) } : {},
      },
    };
  },
});
