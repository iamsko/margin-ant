import { Mark, mergeAttributes } from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    privateText: {
      /** Marks the selection as private, or takes the mark off where it already is. */
      togglePrivate: () => ReturnType;
      unsetPrivate: () => ReturnType;
    };
  }
}

/**
 * Private text: readable to the person, shown with a soft outline and a small lock, but never given to an AI.
 * Stored as <span data-private="true">…</span>; every path that hands notes to a model runs redactPrivate
 * (src/lib/privateText.ts), so models only see "[private]".
 */
export const PrivateText = Mark.create({
  name: "privateText",
  // Kept outside highlights and links, so a whole private run is one span in the saved note.
  priority: 1100,
  inclusive: false,
  excludes: "",

  parseHTML() {
    return [{ tag: "span[data-private]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-private": "true",
        class: "private-text",
        title: "Private: hidden from AI",
      }),
      0,
    ];
  },

  addCommands() {
    return {
      togglePrivate: () => ({ commands }) => commands.toggleMark(this.name, undefined, { extendEmptyMarkRange: true }),
      unsetPrivate: () => ({ commands }) => commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.togglePrivate(),
    };
  },
});
