import { confirmRemoval } from "../components/HoldDelete";
import { Node, mergeAttributes, wrappingInputRule } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import {
  AlertTriangle,
  Flag,
  Info,
  Lightbulb,
  Quote,
  Trash2,
  type LucideIcon,
} from "lucide-react";

export type CalloutVariant = "note" | "tip" | "important" | "warning" | "quote";

interface VariantMeta {
  id: CalloutVariant;
  label: string;
  Icon: LucideIcon;
}

export const CALLOUT_VARIANTS: readonly VariantMeta[] = [
  { id: "note", label: "Note", Icon: Info },
  { id: "tip", label: "Tip", Icon: Lightbulb },
  { id: "important", label: "Important", Icon: Flag },
  { id: "warning", label: "Warning", Icon: AlertTriangle },
  { id: "quote", label: "Quote", Icon: Quote },
] as const;

function normalizeVariant(raw: unknown): CalloutVariant {
  const s = typeof raw === "string" ? raw.toLowerCase().trim() : "";
  if (
    s === "note" ||
    s === "tip" ||
    s === "important" ||
    s === "warning" ||
    s === "quote"
  ) {
    return s;
  }
  if (s === "info") return "note";
  if (s === "caution" || s === "danger") return "warning";
  return "note";
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    calloutBlock: {
      insertCallout: (variant?: CalloutVariant) => ReturnType;
      setCallout: (variant?: CalloutVariant) => ReturnType;
      toggleCallout: (variant?: CalloutVariant) => ReturnType;
    };
  }
}

function CalloutBlockView({
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const variant = normalizeVariant(node.attrs.variant);
  const activeMeta =
    CALLOUT_VARIANTS.find((v) => v.id === variant) ?? CALLOUT_VARIANTS[0];
  const ActiveIcon = activeMeta.Icon;

  return (
    <NodeViewWrapper
      className={`folio-callout folio-callout--${variant}${selected ? " is-selected" : ""}`}
      data-callout-variant={variant}
      data-testid={`callout-block-${variant}`}
    >
      <div
        className="folio-callout-header"
        contentEditable={false}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="folio-callout-badge">
          <span className="folio-callout-icon-wrap" aria-hidden="true">
            <ActiveIcon size={14} strokeWidth={1.85} />
          </span>
          <span className="folio-callout-active-label">{activeMeta.label}</span>
        </div>

        <div className="folio-callout-controls">
          <div
            className="folio-callout-switcher"
            role="group"
            aria-label="Callout variant"
            data-testid="callout-variant-switcher"
          >
            {CALLOUT_VARIANTS.map((item) => {
              const isActive = item.id === variant;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`folio-callout-pill${isActive ? " is-active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    updateAttributes({ variant: item.id });
                  }}
                  aria-pressed={isActive}
                  title={`Switch to ${item.label} callout`}
                  data-testid={`callout-variant-${item.id}`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="folio-callout-delete"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void confirmRemoval("Delete callout?").then(ok=>{if(ok)deleteNode();});
            }}
            title="Remove callout"
            aria-label="Remove callout"
            data-testid="callout-delete-btn"
          >
            <Trash2 size={13} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <NodeViewContent className="folio-callout-content" />
    </NodeViewWrapper>
  );
}

const CALLOUT_INPUT_RULE_RE =
  /^:::(note|tip|important|warning|quote)\s$/i;

export const CalloutBlock = Node.create({
  name: "calloutBlock",
  group: "block",
  content: "block+",
  defining: true,
  draggable: true,

  addAttributes() {
    return {
      variant: {
        default: "note" as CalloutVariant,
        parseHTML: (el) => normalizeVariant(el.getAttribute("data-callout")),
        renderHTML: (attrs) => ({
          "data-callout": normalizeVariant(attrs.variant),
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-callout]",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes), 0];
  },

  addCommands() {
    return {
      insertCallout:
        (variant = "note") =>
        ({ commands, state }) => {
          const normalized = normalizeVariant(variant);
          const { empty } = state.selection;
          if (!empty) {
            return commands.wrapIn(this.name, { variant: normalized });
          }
          return commands.insertContent({
            type: this.name,
            attrs: { variant: normalized },
            content: [{ type: "paragraph" }],
          });
        },
      setCallout:
        (variant = "note") =>
        ({ commands }) => {
          return commands.wrapIn(this.name, {
            variant: normalizeVariant(variant),
          });
        },
      toggleCallout:
        (variant = "note") =>
        ({ commands, editor }) => {
          const normalized = normalizeVariant(variant);
          if (editor.isActive(this.name)) {
            return commands.lift(this.name);
          }
          return commands.wrapIn(this.name, { variant: normalized });
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0) return false;

        for (let depth = $from.depth; depth > 0; depth -= 1) {
          const ancestor = $from.node(depth);
          if (ancestor.type.name === this.name) {
            const isFirstChild = $from.index(depth) === 0;
            const isEmptyCallout = ancestor.textContent.length === 0 && ancestor.childCount <= 1;
            if (isFirstChild && isEmptyCallout) {
              return editor.commands.lift(this.name);
            }
            break;
          }
        }
        return false;
      },
      "Mod-Enter": ({ editor }) => {
        const { state } = editor;
        const { $from } = state.selection;
        for (let depth = $from.depth; depth > 0; depth -= 1) {
          if ($from.node(depth).type.name === this.name) {
            const posAfter = $from.after(depth);
            const paragraphType = state.schema.nodes.paragraph;
            if (!paragraphType) return false;
            return editor.commands.command(({ tr, dispatch }) => {
              if (dispatch) {
                const pNode = paragraphType.create();
                tr.insert(posAfter, pNode);
                tr.setSelection(Selection.near(tr.doc.resolve(posAfter + 1)));
                dispatch(tr.scrollIntoView());
              }
              return true;
            });
          }
        }
        return false;
      },
    };
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: CALLOUT_INPUT_RULE_RE,
        type: this.type,
        getAttributes: (match) => ({
          variant: normalizeVariant(match[1]),
        }),
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutBlockView, {
      stopEvent: ({ event }) => {
        const raw = event.target as globalThis.Node | null;
        const el =
          raw instanceof HTMLElement ? raw : raw?.parentElement ?? null;
        return Boolean(
          el?.closest(
            ".folio-callout-header, .folio-callout-switcher, .folio-callout-pill, .folio-callout-delete, .callout-header, .callout-variant-btn, .callout-delete-btn, button"
          )
        );
      },
    });
  },
});
