import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Node, mergeAttributes, nodeInputRule, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { ArrowUpRight, FileText, FolderOpen, Plus } from "lucide-react";

export interface WikiLinkNoteOption {
  id: string;
  title: string;
  folder_name?: string;
  space_name?: string;
}

export interface WikiLinkExtensionOptions {
  getNotes: () => WikiLinkNoteOption[];
  onOpenNote: (noteId: string, title: string, inSidebar: boolean) => void;
}

export interface WikiLinkAttrs {
  noteId: string;
  title: string;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    wikiLink: {
      insertWikiLink: (attrs: WikiLinkAttrs) => ReturnType;
    };
  }
}

function WikiLinkPillView({ node, selected, extension }: NodeViewProps) {
  const noteId = (node.attrs.noteId as string) || "";
  const title = (node.attrs.title as string) || "Untitled Note";
  const opts = extension.options as WikiLinkExtensionOptions;

  const handleClick = (e: ReactMouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const openAsMain = e.ctrlKey || e.metaKey;
    opts.onOpenNote?.(noteId, title, !openAsMain);
  };

  return (
    <NodeViewWrapper
      as="span"
      className={`folio-wikilink-pill${selected ? " is-selected" : ""}`}
      onMouseDown={(e: ReactMouseEvent<HTMLSpanElement>) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={handleClick}
      title={`${title} — Click to preview side-by-side · Ctrl+Click to open note`}
      role="link"
      tabIndex={0}
      onKeyDown={(e: ReactKeyboardEvent<HTMLSpanElement>) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          opts.onOpenNote?.(noteId, title, !(e.ctrlKey || e.metaKey));
        }
      }}
      data-testid="wiki-link-pill"
    >
      <FileText
        size={12}
        strokeWidth={1.9}
        className="folio-wikilink-icon"
        aria-hidden="true"
      />
      <span className="folio-wikilink-label">{title}</span>
    </NodeViewWrapper>
  );
}

interface ActiveWikiTrigger {
  from: number;
  to: number;
  query: string;
}

function detectWikiTrigger(state: EditorState): ActiveWikiTrigger | null {
  const { selection } = state;
  if (!selection.empty) return null;

  const { $from } = selection;
  if ($from.parent.type.spec.code) return null;
  if ($from.marks().some((m) => m.type.spec.code)) return null;

  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    "\ufffc"
  );
  const match = textBefore.match(/\[\[([^\[\]\n\ufffc]{0,80})$/);
  if (!match) return null;

  const query = match[1];
  const from = $from.pos - match[0].length;
  const to = $from.pos;
  return { from, to, query };
}

function filterWikiNotes(
  notes: WikiLinkNoteOption[],
  rawQuery: string
): WikiLinkNoteOption[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return notes.slice(0, 10);
  }

  const scored: Array<{ note: WikiLinkNoteOption; score: number }> = [];
  for (const note of notes) {
    const titleLower = (note.title || "Untitled Note").toLowerCase();
    const folderLower = (note.folder_name || "").toLowerCase();
    const spaceLower = (note.space_name || "").toLowerCase();

    if (titleLower === q) {
      scored.push({ note, score: 100 });
    } else if (titleLower.startsWith(q)) {
      scored.push({ note, score: 80 });
    } else if (titleLower.includes(q)) {
      scored.push({ note, score: 60 });
    } else if (`${spaceLower} ${folderLower}`.includes(q)) {
      scored.push({ note, score: 35 });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10).map((s) => s.note);
}

interface WikiMenuOption {
  noteId: string;
  title: string;
  breadcrumb?: string;
  isCustomCreate?: boolean;
}

interface WikiPopoverProps {
  x: number;
  y: number;
  flipUp: boolean;
  query: string;
  items: WikiMenuOption[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onPick: (item: WikiMenuOption) => void;
}

function WikiLinkAutocompletePopover({
  x,
  y,
  flipUp,
  query,
  items,
  selectedIndex,
  onSelectIndex,
  onPick,
}: WikiPopoverProps) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-wiki-idx="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const posStyle: React.CSSProperties = {
    left: `${x}px`,
    top: flipUp ? undefined : `${y + 6}px`,
    bottom: flipUp ? `${window.innerHeight - y + 22}px` : undefined,
  };

  return (
    <div
      className="folio-floating-menu folio-wikilink-menu"
      style={posStyle}
      role="listbox"
      aria-label="Link to note"
      onMouseDown={(e) => {
        // Keep focus inside editor
        e.preventDefault();
      }}
      data-testid="wiki-link-popover"
    >
      <div className="folio-floating-header">
        <span className="folio-floating-eyebrow">Link to Note</span>
        <span className="folio-floating-hint">Enter · Esc</span>
      </div>

      <div className="folio-floating-list scroller" ref={listRef}>
        {items.length === 0 ? (
          <div className="folio-floating-empty">
            {query.trim() ? `No matching notes for "${query.trim()}"` : "Type a note title…"}
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={`${item.noteId || "custom"}-${item.title}-${idx}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-wiki-idx={idx}
                className={`folio-floating-item${isSelected ? " is-active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onMouseEnter={() => onSelectIndex(idx)}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onPick(item);
                }}
                data-testid={`wiki-link-option-${idx}`}
              >
                <span className="folio-floating-item-icon" aria-hidden="true">
                  {item.isCustomCreate ? (
                    <Plus size={14} strokeWidth={1.85} />
                  ) : (
                    <FileText size={14} strokeWidth={1.85} />
                  )}
                </span>
                <span className="folio-floating-item-body">
                  <span className="folio-floating-item-title">
                    {item.isCustomCreate
                      ? `Link to "${item.title}"`
                      : item.title || "Untitled Note"}
                  </span>
                  {item.breadcrumb ? (
                    <span className="folio-floating-item-meta">
                      <FolderOpen size={10} strokeWidth={1.8} />
                      <span>{item.breadcrumb}</span>
                    </span>
                  ) : null}
                </span>
                <ArrowUpRight
                  size={12}
                  strokeWidth={1.75}
                  className="folio-floating-item-arrow"
                  aria-hidden="true"
                />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

const WIKI_AUTOCOMPLETE_KEY = new PluginKey("folioWikiLinkAutocomplete");
const WIKI_CLOSING_INPUT_RE = /\[\[([^\[\]|]+?)(?:\|([^\[\]]+?))?\]\]$/;

export function createWikiLinkExtension(opts: WikiLinkExtensionOptions) {
  return Node.create<WikiLinkExtensionOptions>({
    name: "wikiLink",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,

    addOptions() {
      return opts;
    },

    addAttributes() {
      return {
        noteId: {
          default: "",
          parseHTML: (el) => el.getAttribute("data-note-id") || "",
          renderHTML: (attrs) => ({
            "data-note-id": attrs.noteId || "",
          }),
        },
        title: {
          default: "",
          parseHTML: (el) =>
            el.getAttribute("data-title") ||
            (el.textContent || "").replace(/^\[\[|\]\]$/g, "").trim() ||
            "Untitled Note",
          renderHTML: (attrs) => ({
            "data-title": attrs.title || "Untitled Note",
          }),
        },
      };
    },

    parseHTML() {
      return [
        { tag: "span[data-wiki-link]" },
        { tag: 'span[data-type="wiki-link"]' },
      ];
    },

    renderHTML({ node, HTMLAttributes }) {
      const label = (node.attrs.title as string) || "Untitled Note";
      return [
        "span",
        mergeAttributes(HTMLAttributes, { "data-wiki-link": "true" }),
        `[[${label}]]`,
      ];
    },

    renderText({ node }) {
      const label = (node.attrs.title as string) || "Untitled Note";
      return `[[${label}]]`;
    },

    addCommands() {
      return {
        insertWikiLink:
          (attrs) =>
          ({ commands }) => {
            return commands.insertContent([
              {
                type: this.name,
                attrs: {
                  noteId: attrs.noteId || "",
                  title: attrs.title || "Untitled Note",
                },
              },
              { type: "text", text: " " },
            ]);
          },
      };
    },

    addInputRules() {
      return [
        nodeInputRule({
          find: WIKI_CLOSING_INPUT_RE,
          type: this.type,
          getAttributes: (match) => {
            const rawTitle = (match[1] || "").trim() || "Untitled Note";
            const explicitId = (match[2] || "").trim();
            if (explicitId) {
              return { noteId: explicitId, title: rawTitle };
            }
            const existing = (this.options.getNotes?.() || []).find(
              (n) => n.title.trim().toLowerCase() === rawTitle.toLowerCase()
            );
            return {
              noteId: existing?.id || "",
              title: existing?.title || rawTitle,
            };
          },
        }),
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(WikiLinkPillView, {
        stopEvent: () => true,
      });
    },

    addProseMirrorPlugins() {
      const editor: Editor = this.editor;
      const extOptions = this.options;
      const nodeTypeName = this.name;

      let activeTrigger: ActiveWikiTrigger | null = null;
      let menuOptions: WikiMenuOption[] = [];
      let selectedIndex = 0;
      let dismissedAtFrom: number | null = null;
      let containerEl: HTMLDivElement | null = null;
      let root: Root | null = null;

      const buildOptions = (query: string): WikiMenuOption[] => {
        const notes = extOptions.getNotes?.() || [];
        const matched = filterWikiNotes(notes, query);
        const items: WikiMenuOption[] = matched.map((n) => {
          const crumbParts = [n.space_name, n.folder_name].filter(Boolean);
          return {
            noteId: n.id,
            title: n.title || "Untitled Note",
            breadcrumb: crumbParts.length > 0 ? crumbParts.join(" / ") : undefined,
          };
        });

        const trimmed = query.trim();
        if (
          trimmed.length > 0 &&
          !items.some((i) => i.title.toLowerCase() === trimmed.toLowerCase())
        ) {
          items.push({
            noteId: "",
            title: trimmed,
            isCustomCreate: true,
          });
        }
        return items;
      };

      const executePick = (item: WikiMenuOption) => {
        if (!activeTrigger) return;
        const { from, to } = activeTrigger;
        activeTrigger = null;
        hideMenu();

        editor
          .chain()
          .focus()
          .deleteRange({ from, to })
          .insertContent([
            {
              type: nodeTypeName,
              attrs: {
                noteId: item.noteId,
                title: item.title,
              },
            },
            { type: "text", text: " " },
          ])
          .run();
      };

      const ensureRoot = () => {
        if (!containerEl && typeof document !== "undefined") {
          containerEl = document.createElement("div");
          containerEl.className = "folio-portal-host";
          document.body.appendChild(containerEl);
          root = createRoot(containerEl);
        }
      };

      const hideMenu = () => {
        if (root) {
          root.render(null);
        }
      };

      const renderMenu = (view: EditorView) => {
        if (!activeTrigger) {
          hideMenu();
          return;
        }
        ensureRoot();
        if (!root) return;

        let coords = { left: 120, bottom: 120, top: 100 };
        try {
          coords = view.coordsAtPos(activeTrigger.from);
        } catch {
          // Fallback if position is temporarily unmeasured
        }

        const menuWidth = 312;
        const maxLeft = Math.max(12, window.innerWidth - menuWidth - 12);
        const clampedX = Math.max(12, Math.min(coords.left, maxLeft));
        const flipUp = window.innerHeight - coords.bottom < 250 && coords.top > 260;

        root.render(
          <WikiLinkAutocompletePopover
            x={clampedX}
            y={flipUp ? coords.top : coords.bottom}
            flipUp={flipUp}
            query={activeTrigger.query}
            items={menuOptions}
            selectedIndex={selectedIndex}
            onSelectIndex={(idx) => {
              selectedIndex = idx;
              renderMenu(view);
            }}
            onPick={executePick}
          />
        );
      };

      const syncFromView = (view: EditorView) => {
        if (!view.hasFocus()) {
          activeTrigger = null;
          hideMenu();
          return;
        }

        const detected = detectWikiTrigger(view.state);
        if (!detected) {
          activeTrigger = null;
          dismissedAtFrom = null;
          hideMenu();
          return;
        }

        if (dismissedAtFrom === detected.from) {
          activeTrigger = null;
          hideMenu();
          return;
        }

        const prevQuery = activeTrigger?.query;
        activeTrigger = detected;
        menuOptions = buildOptions(detected.query);
        if (prevQuery !== detected.query) {
          selectedIndex = 0;
        } else if (selectedIndex >= menuOptions.length) {
          selectedIndex = Math.max(0, menuOptions.length - 1);
        }
        renderMenu(view);
      };

      return [
        new Plugin({
          key: WIKI_AUTOCOMPLETE_KEY,
          props: {
            handleKeyDown(view, event) {
              if (!activeTrigger) return false;

              if (event.key === "Escape") {
                event.preventDefault();
                dismissedAtFrom = activeTrigger.from;
                activeTrigger = null;
                hideMenu();
                return true;
              }

              if (menuOptions.length === 0) {
                return false;
              }

              if (event.key === "ArrowDown") {
                event.preventDefault();
                selectedIndex = (selectedIndex + 1) % menuOptions.length;
                renderMenu(view);
                return true;
              }

              if (event.key === "ArrowUp") {
                event.preventDefault();
                selectedIndex =
                  (selectedIndex - 1 + menuOptions.length) % menuOptions.length;
                renderMenu(view);
                return true;
              }

              if (event.key === "Enter" || event.key === "Tab") {
                const chosen = menuOptions[selectedIndex];
                if (chosen) {
                  event.preventDefault();
                  executePick(chosen);
                  return true;
                }
              }

              return false;
            },
          },
          view(editorView) {
            const onDocMouseDown = (ev: MouseEvent) => {
              if (!activeTrigger || !containerEl) return;
              if (containerEl.contains(ev.target as globalThis.Node)) return;
              activeTrigger = null;
              hideMenu();
            };
            window.addEventListener("mousedown", onDocMouseDown);

            return {
              update(view) {
                syncFromView(view);
              },
              destroy() {
                window.removeEventListener("mousedown", onDocMouseDown);
                activeTrigger = null;
                const mountedRoot = root;
                const hostEl = containerEl;
                root = null;
                containerEl = null;
                if (mountedRoot) {
                  queueMicrotask(() => {
                    mountedRoot.unmount();
                    hostEl?.remove();
                  });
                } else {
                  hostEl?.remove();
                }
                void editorView;
              },
            };
          },
        }),
      ];
    },
  });
}
