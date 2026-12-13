import { useEffect, useRef } from "react";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { createRoot, type Root } from "react-dom/client";
import {
  AlertTriangle,
  CheckSquare,
  Code2,
  Flag,
  Globe,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Info,
  LayoutGrid,
  Lightbulb,
  List,
  ListOrdered,
  Minus,
  Quote,
  Table as TableIcon,
  type LucideIcon,
} from "lucide-react";
import type { CalloutVariant } from "./CalloutBlock";

export interface SlashCommandActions {
  onInsertImage: () => void;
  onInsertGallery?: () => void;
  onInsertLinkCard: () => void;
}

interface SlashCommandItem {
  id: string;
  title: string;
  description: string;
  category: "Typography" | "Lists" | "Editorial Callouts" | "Rich Blocks & Media";
  shortcut?: string;
  keywords: string[];
  Icon: LucideIcon;
  execute: (editor: Editor, range: { from: number; to: number }) => void;
}

function insertCalloutFromSlash(
  editor: Editor,
  range: { from: number; to: number },
  variant: CalloutVariant
) {
  editor.chain().focus().deleteRange(range).run();
  const { $from } = editor.state.selection;
  const parentEmpty =
    $from.parent.type.name === "paragraph" &&
    $from.parent.textContent.trim().length === 0;

  if (parentEmpty) {
    editor.chain().focus().setCallout(variant).run();
  } else {
    editor.chain().focus().insertCallout(variant).run();
  }
}

function buildSlashCommandItems(actions: SlashCommandActions): SlashCommandItem[] {
  return [
    {
      id: "h1",
      title: "Heading 1",
      description: "Primary section display title",
      category: "Typography",
      shortcut: "#",
      keywords: ["h1", "heading", "title", "large"],
      Icon: Heading1,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).setNode("heading", { level: 1 }).run();
      },
    },
    {
      id: "h2",
      title: "Heading 2",
      description: "Major subsection header",
      category: "Typography",
      shortcut: "##",
      keywords: ["h2", "heading", "subtitle", "medium"],
      Icon: Heading2,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).setNode("heading", { level: 2 }).run();
      },
    },
    {
      id: "h3",
      title: "Heading 3",
      description: "Compact topic heading",
      category: "Typography",
      shortcut: "###",
      keywords: ["h3", "heading", "small"],
      Icon: Heading3,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).setNode("heading", { level: 3 }).run();
      },
    },
    {
      id: "bullet-list",
      title: "Bullet List",
      description: "Unordered list of points",
      category: "Lists",
      shortcut: "-",
      keywords: ["bullet", "ul", "unordered", "list"],
      Icon: List,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleBulletList().run();
      },
    },
    {
      id: "numbered-list",
      title: "Numbered List",
      description: "Sequential ordered list",
      category: "Lists",
      shortcut: "1.",
      keywords: ["number", "ordered", "ol", "list", "steps"],
      Icon: ListOrdered,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleOrderedList().run();
      },
    },
    {
      id: "checklist",
      title: "Checklist",
      description: "Interactive task items",
      category: "Lists",
      shortcut: "[]",
      keywords: ["task", "todo", "check", "checkbox", "checklist"],
      Icon: CheckSquare,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleTaskList().run();
      },
    },
    {
      id: "callout-note",
      title: "Callout — Note",
      description: "Calm contextual editorial note",
      category: "Editorial Callouts",
      keywords: ["callout", "note", "info", "aside", "box"],
      Icon: Info,
      execute: (editor, range) => insertCalloutFromSlash(editor, range, "note"),
    },
    {
      id: "callout-tip",
      title: "Callout — Tip",
      description: "Helpful insight or best practice",
      category: "Editorial Callouts",
      keywords: ["callout", "tip", "hint", "idea", "lightbulb"],
      Icon: Lightbulb,
      execute: (editor, range) => insertCalloutFromSlash(editor, range, "tip"),
    },
    {
      id: "callout-important",
      title: "Callout — Important",
      description: "Key decision or essential detail",
      category: "Editorial Callouts",
      keywords: ["callout", "important", "key", "flag", "priority"],
      Icon: Flag,
      execute: (editor, range) => insertCalloutFromSlash(editor, range, "important"),
    },
    {
      id: "callout-warning",
      title: "Callout — Warning",
      description: "Caution or constraint to watch",
      category: "Editorial Callouts",
      keywords: ["callout", "warning", "caution", "alert", "danger"],
      Icon: AlertTriangle,
      execute: (editor, range) => insertCalloutFromSlash(editor, range, "warning"),
    },
    {
      id: "callout-quote",
      title: "Callout — Quote",
      description: "Highlighted pull-quote block",
      category: "Editorial Callouts",
      keywords: ["callout", "quote", "citation", "excerpt"],
      Icon: Quote,
      execute: (editor, range) => insertCalloutFromSlash(editor, range, "quote"),
    },
    {
      id: "code-block",
      title: "Code Block",
      description: "Monospace snippet with language & copy",
      category: "Rich Blocks & Media",
      shortcut: "```",
      keywords: ["code", "snippet", "pre", "syntax", "terminal"],
      Icon: Code2,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
      },
    },
    {
      id: "table",
      title: "Table (3×3)",
      description: "Structured 3×3 grid with header row",
      category: "Rich Blocks & Media",
      keywords: ["table", "grid", "rows", "columns", "3x3"],
      Icon: TableIcon,
      execute: (editor, range) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run();
      },
    },
    {
      id: "image",
      title: "Image",
      description: "Add one or many photos (multiple creates a gallery)",
      category: "Rich Blocks & Media",
      keywords: ["image", "photo", "picture", "media", "png", "jpg"],
      Icon: ImagePlus,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        actions.onInsertImage();
      },
    },
    {
      id: "gallery",
      title: "Photo Gallery",
      description: "Arrange multiple photos in a strip, grid, collage, or reel",
      category: "Rich Blocks & Media",
      keywords: ["gallery", "photos", "collage", "grid", "strip", "album", "images"],
      Icon: LayoutGrid,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        if (actions.onInsertGallery) {
          actions.onInsertGallery();
        } else {
          actions.onInsertImage();
        }
      },
    },
    {
      id: "link-card",
      title: "Link Card",
      description: "Rich bookmarked URL card with reader preview",
      category: "Rich Blocks & Media",
      keywords: ["link", "url", "bookmark", "web", "card", "embed"],
      Icon: Globe,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        actions.onInsertLinkCard();
      },
    },
    {
      id: "divider",
      title: "Divider",
      description: "Subtle editorial horizontal hairline",
      category: "Rich Blocks & Media",
      shortcut: "---",
      keywords: ["divider", "hr", "line", "separator", "rule"],
      Icon: Minus,
      execute: (editor, range) => {
        editor.chain().focus().deleteRange(range).setHorizontalRule().run();
      },
    },
  ];
}

interface ActiveSlashTrigger {
  from: number;
  to: number;
  query: string;
}

function detectSlashTrigger(state: EditorState): ActiveSlashTrigger | null {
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

  // Trigger `/` only at start of line/block or after whitespace (never inside URLs like https://)
  const match = textBefore.match(/(?:^|\s)(\/([a-zA-Z0-9_-]{0,32}))$/);
  if (!match) return null;

  const slashSegment = match[1];
  const query = match[2] || "";
  const from = $from.pos - slashSegment.length;
  const to = $from.pos;
  return { from, to, query };
}

function filterSlashItems(
  allItems: SlashCommandItem[],
  rawQuery: string
): SlashCommandItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return allItems;

  return allItems.filter((item) => {
    if (item.title.toLowerCase().includes(q)) return true;
    if (item.description.toLowerCase().includes(q)) return true;
    if (item.category.toLowerCase().includes(q)) return true;
    return item.keywords.some((kw) => kw.includes(q));
  });
}

interface SlashMenuPopoverProps {
  x: number;
  y: number;
  flipUp: boolean;
  query: string;
  items: SlashCommandItem[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onPick: (item: SlashCommandItem) => void;
}

function SlashMenuPopover({
  x,
  y,
  flipUp,
  query,
  items,
  selectedIndex,
  onSelectIndex,
  onPick,
}: SlashMenuPopoverProps) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-slash-idx="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const posStyle: React.CSSProperties = {
    left: `${x}px`,
    top: flipUp ? undefined : `${y + 6}px`,
    bottom: flipUp ? `${window.innerHeight - y + 22}px` : undefined,
  };

  // Group items preserving flat index for keyboard navigation
  const groups: Array<{
    category: string;
    entries: Array<{ item: SlashCommandItem; flatIndex: number }>;
  }> = [];

  items.forEach((item, idx) => {
    const last = groups[groups.length - 1];
    if (last && last.category === item.category) {
      last.entries.push({ item, flatIndex: idx });
    } else {
      groups.push({
        category: item.category,
        entries: [{ item, flatIndex: idx }],
      });
    }
  });

  return (
    <div
      className="folio-floating-menu folio-slash-menu"
      style={posStyle}
      role="listbox"
      aria-label="Insert block command menu"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      data-testid="slash-command-menu"
    >
      <div className="folio-floating-header">
        <span className="folio-floating-eyebrow">
          {query ? `Blocks · /${query}` : "Insert Block"}
        </span>
        <span className="folio-floating-hint">↑↓ · Enter</span>
      </div>

      <div className="folio-floating-list scroller" ref={listRef}>
        {items.length === 0 ? (
          <div className="folio-floating-empty">
            No block commands matching &ldquo;/{query}&rdquo;
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.category} className="folio-slash-group">
              <div className="folio-slash-category">{group.category}</div>
              {group.entries.map(({ item, flatIndex }) => {
                const isSelected = flatIndex === selectedIndex;
                const ItemIcon = item.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-slash-idx={flatIndex}
                    className={`folio-floating-item${isSelected ? " is-active" : ""}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onMouseEnter={() => onSelectIndex(flatIndex)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onPick(item);
                    }}
                    data-testid={`slash-item-${item.id}`}
                  >
                    <span className="folio-floating-item-icon" aria-hidden="true">
                      <ItemIcon size={14} strokeWidth={1.85} />
                    </span>
                    <span className="folio-floating-item-body">
                      <span className="folio-floating-item-title">{item.title}</span>
                      <span className="folio-floating-item-desc">
                        {item.description}
                      </span>
                    </span>
                    {item.shortcut ? (
                      <kbd className="folio-slash-kbd">{item.shortcut}</kbd>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

const SLASH_COMMAND_KEY = new PluginKey("folioSlashCommand");

export function createSlashCommandExtension(actions: SlashCommandActions) {
  const allItems = buildSlashCommandItems(actions);

  return Extension.create({
    name: "slashCommand",

    addProseMirrorPlugins() {
      const editor: Editor = this.editor;

      let activeTrigger: ActiveSlashTrigger | null = null;
      let filteredItems: SlashCommandItem[] = [];
      let selectedIndex = 0;
      let dismissedAtFrom: number | null = null;
      let containerEl: HTMLDivElement | null = null;
      let root: Root | null = null;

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

      const executeItem = (item: SlashCommandItem) => {
        if (!activeTrigger) return;
        const range = { from: activeTrigger.from, to: activeTrigger.to };
        activeTrigger = null;
        hideMenu();
        item.execute(editor, range);
      };

      const renderMenu = (view: EditorView) => {
        if (!activeTrigger) {
          hideMenu();
          return;
        }
        ensureRoot();
        if (!root) return;

        let coords = { left: 120, bottom: 140, top: 120 };
        try {
          coords = view.coordsAtPos(activeTrigger.from);
        } catch {
          // Fallback if unmeasured
        }

        const menuWidth = 320;
        const maxLeft = Math.max(12, window.innerWidth - menuWidth - 12);
        const clampedX = Math.max(12, Math.min(coords.left, maxLeft));
        const flipUp = window.innerHeight - coords.bottom < 310 && coords.top > 320;

        root.render(
          <SlashMenuPopover
            x={clampedX}
            y={flipUp ? coords.top : coords.bottom}
            flipUp={flipUp}
            query={activeTrigger.query}
            items={filteredItems}
            selectedIndex={selectedIndex}
            onSelectIndex={(idx) => {
              selectedIndex = idx;
              renderMenu(view);
            }}
            onPick={executeItem}
          />
        );
      };

      const syncFromView = (view: EditorView) => {
        if (!view.hasFocus()) {
          activeTrigger = null;
          hideMenu();
          return;
        }

        const detected = detectSlashTrigger(view.state);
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
        filteredItems = filterSlashItems(allItems, detected.query);
        if (prevQuery !== detected.query) {
          selectedIndex = 0;
        } else if (selectedIndex >= filteredItems.length) {
          selectedIndex = Math.max(0, filteredItems.length - 1);
        }
        renderMenu(view);
      };

      return [
        new Plugin({
          key: SLASH_COMMAND_KEY,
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

              if (filteredItems.length === 0) {
                return false;
              }

              if (event.key === "ArrowDown") {
                event.preventDefault();
                selectedIndex = (selectedIndex + 1) % filteredItems.length;
                renderMenu(view);
                return true;
              }

              if (event.key === "ArrowUp") {
                event.preventDefault();
                selectedIndex =
                  (selectedIndex - 1 + filteredItems.length) % filteredItems.length;
                renderMenu(view);
                return true;
              }

              if (event.key === "Enter" || event.key === "Tab") {
                const chosen = filteredItems[selectedIndex];
                if (chosen) {
                  event.preventDefault();
                  executeItem(chosen);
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
