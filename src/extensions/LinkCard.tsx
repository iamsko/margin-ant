import { confirmRemoval } from "../components/HoldDelete";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Globe, PanelRightOpen, Trash2 } from "lucide-react";

export interface LinkCardAttrs {
  url: string;
  title: string;
  description: string;
  siteName: string;
  faviconUrl: string | null;
  imageUrl: string | null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    linkCard: {
      insertLinkCard: (attrs: LinkCardAttrs) => ReturnType;
    };
  }
}

function getDisplayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function LinkCardView({ node, selected, deleteNode, extension }: NodeViewProps) {
  const url = (node.attrs.url as string) || "";
  const title = (node.attrs.title as string) || getDisplayHost(url);
  const description = (node.attrs.description as string) || "";
  const siteName = (node.attrs.siteName as string) || getDisplayHost(url);
  const faviconUrl = (node.attrs.faviconUrl as string | null) ?? null;

  const onOpenPreview = extension.options.onOpenPreview as
    | ((url: string, title?: string) => void)
    | undefined;

  const handleOpen = () => {
    if (onOpenPreview) {
      onOpenPreview(url, title);
    }
  };

  return (
    <NodeViewWrapper
      className={`link-card-node${selected ? " is-selected" : ""}`}
      data-testid="link-card-node"
    >
      <div
        className="link-card-surface"
        role="button"
        tabIndex={0}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={handleOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleOpen();
          }
        }}
        contentEditable={false}
        data-testid="link-card-button"
      >
        <div className="link-card-main">
          <div className="link-card-header-row">
            <span className="link-card-favicon-wrap">
              {faviconUrl ? (
                <img
                  src={faviconUrl}
                  alt=""
                  className="link-card-favicon"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              ) : (
                <Globe size={14} className="link-card-globe" />
              )}
            </span>
            <span className="link-card-site">{siteName}</span>
            <span className="link-card-open-hint">
              <PanelRightOpen size={13} />
              <span>Preview</span>
            </span>
          </div>

          <div className="link-card-title">{title}</div>
          {description ? (
            <div className="link-card-desc">{description}</div>
          ) : null}
          <div className="link-card-url">{url}</div>
        </div>

        <button
          type="button"
          className="link-card-delete-btn"
          title="Remove link card"
          aria-label="Remove link card"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.stopPropagation();
            void confirmRemoval("Delete link card?").then(ok=>{if(ok)deleteNode();});
          }}
          data-testid="link-card-delete-btn"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </NodeViewWrapper>
  );
}

export const LinkCard = Node.create<{
  onOpenPreview?: (url: string, title?: string) => void;
}>({
  name: "linkCard",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return {
      onOpenPreview: undefined,
    };
  },

  addAttributes() {
    return {
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
      siteName: { default: "" },
      faviconUrl: { default: null },
      imageUrl: { default: null },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="link-card"]' },
      { tag: 'div[data-link-card="true"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "link-card",
        "data-link-card": "true",
      }),
      HTMLAttributes.title || HTMLAttributes.url || "",
    ];
  },

  addCommands() {
    return {
      insertLinkCard:
        (attrs) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs,
          });
        },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(LinkCardView, {
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest("[data-drag-handle]")) return false;
        return Boolean(t?.closest("button, .link-card-surface"));
      },
    });
  },
});
