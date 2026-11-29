import { mediaHtml } from "../lib/mediaSrc";
import { confirmRemoval } from "../components/HoldDelete";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  ArrowUpRight,
  Bold,
  CheckSquare,
  Code2,
  Columns2,
  Eye,
  FileCode2,
  Folder,
  Hash,
  Heading1,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  MessageSquareQuote,
  Network,
  PenLine,
  Plus,
  Table,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { fileToBase64 } from "../components/timeUtils";
import { importImageFromBytes, importImageFromPath, pickImageFile } from "../lib/api";
import { markdownToHtml } from "../lib/markdown";
import type { BrainLink, BrainNode } from "./types";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read image"));
    reader.readAsDataURL(file);
  });
}

function extractBacklinkSnippet(contentMd: string, targetTitle: string): string {
  if (!contentMd.trim()) return "";
  const lines = contentMd.split(/\r?\n/);
  const escaped = targetTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wikiRe = new RegExp(`\\[\\[${escaped}(?:\\|[^\\]]+)?\\]\\]`, "i");
  const matchingLine = lines.find((line) => wikiRe.test(line));
  if (!matchingLine) {
    const fallback = contentMd.replace(/[#>*_`~-]/g, " ").replace(/\s+/g, " ").trim();
    return fallback.length > 110 ? `${fallback.slice(0, 110).trimEnd()}…` : fallback;
  }
  const cleaned = matchingLine
    .replace(/^\s*(?:[-*+]|\d+\.|>+)\s*/, "")
    .replace(/\[\[([^\[\]|]+?)(?:\|([^\[\]]+?))?\]\]/g, (_, a: string, b?: string) =>
      b ? `[[${b}]]` : `[[${a}]]`
    )
    .trim();
  return cleaned.length > 120 ? `${cleaned.slice(0, 120).trimEnd()}…` : cleaned;
}

function detectActiveWikiQuery(
  text: string,
  cursorPos: number
): { start: number; query: string } | null {
  const before = text.slice(0, cursorPos);
  const lastOpen = before.lastIndexOf("[[");
  if (lastOpen === -1) return null;
  const segment = before.slice(lastOpen + 2);
  if (segment.includes("]]") || segment.includes("\n") || segment.includes("[")) {
    return null;
  }
  const pipeIdx = segment.indexOf("|");
  const query = pipeIdx >= 0 ? segment.slice(0, pipeIdx) : segment;
  return { start: lastOpen, query };
}

function decoratePreviewHtml(
  rawHtml: string,
  nodesByTitleLower: Map<string, BrainNode>,
  nodesById: Map<string, BrainNode>
): string {
  if (!rawHtml) return "";
  if (typeof DOMParser === "undefined") return rawHtml;

  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  doc.querySelectorAll("span[data-wiki-link='true']").forEach((span) => {
    const rawId = (span.getAttribute("data-note-id") || "").trim();
    const rawTitle = (span.getAttribute("data-title") || "").trim();
    const resolved =
      (rawId && nodesById.get(rawId)) ||
      nodesByTitleLower.get(rawTitle.toLowerCase()) ||
      null;
    if (resolved) {
      span.setAttribute("data-resolved", "true");
      span.setAttribute("data-resolved-id", resolved.id);
      span.setAttribute("title", `Open "${resolved.title}"`);
    } else {
      span.setAttribute("data-resolved", "false");
      span.setAttribute("title", `Create & link "${rawTitle}"`);
    }
  });

  // Decorate inline #tags in text nodes outside code/pre/a/span[data-wiki-link]
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parent = current.parentElement;
    if (
      parent &&
      !parent.closest("code, pre, a, [data-wiki-link]") &&
      current.nodeValue &&
      current.nodeValue.includes("#")
    ) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  const tagRe = /(^|\s)#([a-zA-Z0-9_\-/]+)/g;
  for (const textNode of textNodes) {
    const val = textNode.nodeValue || "";
    if (!tagRe.test(val)) continue;
    tagRe.lastIndex = 0;
    const frag = doc.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(val)) !== null) {
      const lead = match[1] || "";
      const tagName = match[2];
      const matchStart = match.index + lead.length;
      if (matchStart > lastIndex) {
        frag.appendChild(doc.createTextNode(val.slice(lastIndex, matchStart)));
      }
      const chip = doc.createElement("span");
      chip.className = "sb-md-inline-tag";
      chip.setAttribute("data-tag", tagName.toLowerCase());
      chip.textContent = `#${tagName}`;
      frag.appendChild(chip);
      lastIndex = matchStart + 1 + tagName.length;
    }
    if (lastIndex < val.length) {
      frag.appendChild(doc.createTextNode(val.slice(lastIndex)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  return doc.body.innerHTML;
}

export type BrainEditorViewMode = "write" | "split" | "preview";

export interface BrainMarkdownEditorProps {
  initialMode?: BrainEditorViewMode;
  node: BrainNode;
  allNodes: BrainNode[];
  links: BrainLink[];
  existingFolders: string[];
  onSaveNode: (
    nodeId: string,
    patch: {
      title?: string;
      folder_path?: string;
      content_md?: string;
      tags?: string[];
    }
  ) => Promise<void>;
  onSelectOrOpenNode: (nodeId: string) => void;
  onCreateAndLinkNode: (targetTitle: string) => Promise<BrainNode | null>;
  onConnectToNode: (targetNodeId: string) => Promise<void>;
  onDisconnectNode: (targetNodeIdOrTitle: string) => Promise<void>;
  onDeleteNode: (nodeId: string) => void;
}

export function BrainMarkdownEditor({
  initialMode = "preview",
  node,
  allNodes,
  links,
  existingFolders,
  onSaveNode,
  onSelectOrOpenNode,
  onCreateAndLinkNode,
  onConnectToNode,
  onDisconnectNode,
  onDeleteNode,
}: BrainMarkdownEditorProps) {
  const [viewMode, setViewMode] = useState<BrainEditorViewMode>(initialMode);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [folderDraft, setFolderDraft] = useState(node.folder_path);
  const [mdDraft, setMdDraft] = useState(node.content_md);
  const [tagsDraft, setTagsDraft] = useState<string[]>(node.tags);
  const [newTagInput, setNewTagInput] = useState("");
  const [addingTag, setAddingTag] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty">("saved");
  const [importingImage, setImportingImage] = useState(false);
  const [dragOverEditor, setDragOverEditor] = useState(false);

  // WikiLink autocomplete state
  const [wikiMenu, setWikiMenu] = useState<{ start: number; query: string } | null>(null);
  const [wikiActiveIdx, setWikiActiveIdx] = useState(0);

  // Quick "Connect another node" picker
  const [connectQuery, setConnectQuery] = useState("");
  const [connectDropdownOpen, setConnectDropdownOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fallbackFileInputRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<number>(0);
  const dirtyPatchRef = useRef<{
    nodeId: string;
    title: string;
    folder_path: string;
    content_md: string;
    tags: string[];
  } | null>(null);
  const onSaveRef = useRef(onSaveNode);
  onSaveRef.current = onSaveNode;

  // Flush any pending save when switching nodes or unmounting
  const flushPendingSave = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    const pending = dirtyPatchRef.current;
    if (!pending) return;
    dirtyPatchRef.current = null;
    setSaveState("saving");
    try {
      await onSaveRef.current(pending.nodeId, {
        title: pending.title,
        folder_path: pending.folder_path,
        content_md: pending.content_md,
        tags: pending.tags,
      });
      setSaveState("saved");
    } catch {
      setSaveState("dirty");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (dirtyPatchRef.current) {
        const pending = dirtyPatchRef.current;
        dirtyPatchRef.current = null;
        void onSaveRef.current(pending.nodeId, {
          title: pending.title,
          folder_path: pending.folder_path,
          content_md: pending.content_md,
          tags: pending.tags,
        });
      }
      window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Sync drafts when switching to a different node or when external MCP updates arrive (if not actively dirty)
  const prevNodeIdRef = useRef(node.id);
  useEffect(() => {
    if (prevNodeIdRef.current !== node.id) {
      if (dirtyPatchRef.current) {
        const stale = dirtyPatchRef.current;
        dirtyPatchRef.current = null;
        void onSaveRef.current(stale.nodeId, {
          title: stale.title,
          folder_path: stale.folder_path,
          content_md: stale.content_md,
          tags: stale.tags,
        });
      }
      window.clearTimeout(saveTimerRef.current);
      prevNodeIdRef.current = node.id;
      setTitleDraft(node.title);
      setFolderDraft(node.folder_path);
      setMdDraft(node.content_md);
      setTagsDraft(node.tags);
      setWikiMenu(null);
      setSaveState("saved");
      return;
    }

    // Same node updated externally (e.g. connectBrainNodes or MCP agent edit)
    if (!dirtyPatchRef.current) {
      setTitleDraft(node.title);
      setFolderDraft(node.folder_path);
      setMdDraft(node.content_md);
      setTagsDraft(node.tags);
    }
  }, [node.id, node.title, node.folder_path, node.content_md, node.tags, node.updated_at]);

  const scheduleSave = useCallback(
    (next: {
      title?: string;
      folder_path?: string;
      content_md?: string;
      tags?: string[];
    }) => {
      const merged = {
        nodeId: node.id,
        title: next.title ?? titleDraft,
        folder_path: next.folder_path ?? folderDraft,
        content_md: next.content_md ?? mdDraft,
        tags: next.tags ?? tagsDraft,
      };
      dirtyPatchRef.current = merged;
      setSaveState("dirty");
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, 320);
    },
    [node.id, titleDraft, folderDraft, mdDraft, tagsDraft, flushPendingSave]
  );

  // Maps for fast resolution
  const { nodesById, nodesByTitleLower } = useMemo(() => {
    const byId = new Map<string, BrainNode>();
    const byTitle = new Map<string, BrainNode>();
    for (const n of allNodes) {
      byId.set(n.id, n);
      byTitle.set(n.title.trim().toLowerCase(), n);
    }
    return { nodesById: byId, nodesByTitleLower: byTitle };
  }, [allNodes]);

  // WikiLink autocomplete candidates
  const wikiCandidates = useMemo(() => {
    if (!wikiMenu) return [];
    const q = wikiMenu.query.trim().toLowerCase();
    return allNodes
      .filter((n) => n.id !== node.id && (!q || n.title.toLowerCase().includes(q) || n.folder_path.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [wikiMenu, allNodes, node.id]);

  const exactWikiMatchExists = useMemo(() => {
    if (!wikiMenu) return true;
    const q = wikiMenu.query.trim().toLowerCase();
    if (!q) return true;
    return nodesByTitleLower.has(q);
  }, [wikiMenu, nodesByTitleLower]);

  const insertAtSelection = useCallback(
    (before: string, after = "", defaultInner = "") => {
      const el = textareaRef.current;
      if (!el) {
        const nextMd = `${mdDraft}${mdDraft.endsWith("\n") || !mdDraft ? "" : "\n"}${before}${defaultInner}${after}`;
        setMdDraft(nextMd);
        scheduleSave({ content_md: nextMd });
        return;
      }
      const start = el.selectionStart ?? mdDraft.length;
      const end = el.selectionEnd ?? mdDraft.length;
      const selected = mdDraft.slice(start, end) || defaultInner;
      const nextMd = `${mdDraft.slice(0, start)}${before}${selected}${after}${mdDraft.slice(end)}`;
      setMdDraft(nextMd);
      scheduleSave({ content_md: nextMd });
      const nextCursorStart = start + before.length;
      const nextCursorEnd = nextCursorStart + selected.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursorStart, nextCursorEnd);
      });
    },
    [mdDraft, scheduleSave]
  );

  const completeWikiLink = useCallback(
    async (targetTitle: string, createIfNew = false) => {
      if (!wikiMenu) return;
      const el = textareaRef.current;
      const cursorEnd = el?.selectionEnd ?? mdDraft.length;
      let finalTitle = targetTitle.trim();
      if (!finalTitle) return;

      if (createIfNew) {
        const created = await onCreateAndLinkNode(finalTitle);
        if (created) finalTitle = created.title;
      }

      const insertion = `[[${finalTitle}]]`;
      const nextMd = `${mdDraft.slice(0, wikiMenu.start)}${insertion}${mdDraft.slice(cursorEnd)}`;
      setMdDraft(nextMd);
      setWikiMenu(null);
      scheduleSave({ content_md: nextMd });

      const caret = wikiMenu.start + insertion.length;
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(caret, caret);
        }
      });
    },
    [wikiMenu, mdDraft, onCreateAndLinkNode, scheduleSave]
  );

  const handleTextareaChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    const caret = e.target.selectionStart ?? nextVal.length;
    setMdDraft(nextVal);
    scheduleSave({ content_md: nextVal });

    const detected = detectActiveWikiQuery(nextVal, caret);
    setWikiMenu(detected);
    setWikiActiveIdx(0);
  };

  const totalWikiOptions =
    wikiCandidates.length + (wikiMenu && !exactWikiMatchExists && wikiMenu.query.trim() ? 1 : 0);

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void flushPendingSave();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      insertAtSelection("**", "**", "bold");
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      insertAtSelection("*", "*", "italic");
      return;
    }

    if (wikiMenu && totalWikiOptions > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setWikiActiveIdx((prev) => (prev + 1) % totalWikiOptions);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setWikiActiveIdx((prev) => (prev - 1 + totalWikiOptions) % totalWikiOptions);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        if (wikiActiveIdx < wikiCandidates.length) {
          void completeWikiLink(wikiCandidates[wikiActiveIdx].title, false);
        } else if (wikiMenu.query.trim()) {
          void completeWikiLink(wikiMenu.query.trim(), true);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setWikiMenu(null);
      }
    }
  };

  // Image Import Handlers (Tauri pickImageFile / importImageFromPath / importImageFromBytes + Browser Data URL fallback)
  const importImageFileObject = useCallback(
    async (file: File) => {
      setImportingImage(true);
      try {
        const cleanCaption = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Image";
        let mediaUrl = "";
        if (isTauriRuntime()) {
          const base64 = await fileToBase64(file);
          const imported = await importImageFromBytes(file.name || "brain-image.png", base64);
          mediaUrl = imported.media_url;
        } else {
          mediaUrl = await fileToDataUrl(file);
        }
        if (mediaUrl) {
          insertAtSelection(`\n![${cleanCaption}](${mediaUrl})\n`, "", "");
        }
      } finally {
        setImportingImage(false);
      }
    },
    [insertAtSelection]
  );

  const handleToolbarPickImage = async () => {
    if (isTauriRuntime()) {
      setImportingImage(true);
      try {
        const pickedPath = await pickImageFile();
        if (!pickedPath) return;
        const imported = await importImageFromPath(pickedPath);
        const fileBase =
          pickedPath
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.[^.]+$/, "")
            .trim() || "Image";
        if (viewMode === "preview") setViewMode("split");
        insertAtSelection(`\n![${fileBase}](${imported.media_url})\n`, "", "");
      } finally {
        setImportingImage(false);
      }
    } else {
      fallbackFileInputRef.current?.click();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    const imageFile = files.find((f) => f.type.startsWith("image/"));
    if (!imageFile) return;
    e.preventDefault();
    void importImageFileObject(imageFile);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragOverEditor(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    const imageFile = files.find((f) => f.type.startsWith("image/"));
    if (!imageFile) return;
    e.preventDefault();
    void importImageFileObject(imageFile);
  };

  const handleAddTag = () => {
    const cleaned = newTagInput.trim().replace(/^#+/, "").toLowerCase();
    if (!cleaned) {
      setAddingTag(false);
      return;
    }
    if (!tagsDraft.includes(cleaned)) {
      const nextTags = [...tagsDraft, cleaned];
      setTagsDraft(nextTags);
      scheduleSave({ tags: nextTags });
    }
    setNewTagInput("");
    setAddingTag(false);
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    if(!await confirmRemoval("Remove #"+tagToRemove+"?"))return;
    const nextTags = tagsDraft.filter((t) => t !== tagToRemove);
    setTagsDraft(nextTags);
    scheduleSave({ tags: nextTags });
  };

  // Rendered Preview HTML
  const renderedHtml = useMemo(() => {
    const lines = mdDraft.split(/\r?\n/);
    const first = lines.findIndex(line => line.trim());
    if (first >= 0 && lines[first].replace(/^#\s+/, "") === titleDraft.trim() && /^#\s+/.test(lines[first])) {
      lines.splice(first, 1);
    }
    const baseHtml = markdownToHtml(lines.join("\n"));
    return decoratePreviewHtml(baseHtml, nodesByTitleLower, nodesById);
  }, [mdDraft, titleDraft, nodesByTitleLower, nodesById]);

  const handlePreviewClick = async (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const wikiSpan = target.closest("span[data-wiki-link='true']") as HTMLElement | null;
    if (wikiSpan) {
      e.preventDefault();
      const resolvedId = wikiSpan.getAttribute("data-resolved-id");
      const rawTitle = wikiSpan.getAttribute("data-title") || "";
      if (resolvedId) {
        await flushPendingSave();
        onSelectOrOpenNode(resolvedId);
      } else if (rawTitle.trim()) {
        const created = await onCreateAndLinkNode(rawTitle.trim());
        if (created) {
          await flushPendingSave();
          onSelectOrOpenNode(created.id);
        }
      }
      return;
    }

    // Interactive task-item checkbox toggling in Preview
    if (target.tagName === "INPUT" && (target as HTMLInputElement).type === "checkbox") {
      const checkboxes = Array.from(
        e.currentTarget.querySelectorAll("li[data-type='taskItem'] input[type='checkbox']")
      );
      const idx = checkboxes.indexOf(target);
      if (idx >= 0) {
        let seen = 0;
        const lines = mdDraft.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          const m = lines[i].match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*.*)$/);
          if (m) {
            if (seen === idx) {
              const toggled = m[2].toLowerCase() === "x" ? " " : "x";
              lines[i] = `${m[1]}${toggled}${m[3]}`;
              const nextMd = lines.join("\n");
              setMdDraft(nextMd);
              scheduleSave({ content_md: nextMd });
              break;
            }
            seen += 1;
          }
        }
      }
    }
  };

  // Outgoing Links & Incoming Backlinks for Connections Inspector
  const outgoingLinks = useMemo(
    () => links.filter((l) => l.source_node_id === node.id),
    [links, node.id]
  );

  const incomingBacklinks = useMemo(() => {
    const titleLower = node.title.trim().toLowerCase();
    return links
      .filter(
        (l) =>
          l.source_node_id !== node.id &&
          (l.target_node_id === node.id ||
            (!l.target_node_id && l.target_title.trim().toLowerCase() === titleLower))
      )
      .map((link) => {
        const sourceNode = nodesById.get(link.source_node_id) ?? null;
        return {
          link,
          sourceNode,
          snippet: sourceNode ? extractBacklinkSnippet(sourceNode.content_md, node.title) : "",
        };
      })
      .filter((item): item is { link: BrainLink; sourceNode: BrainNode; snippet: string } =>
        Boolean(item.sourceNode)
      );
  }, [links, node.id, node.title, nodesById]);

  const connectableNodes = useMemo(() => {
    const alreadyLinkedIds = new Set(
      outgoingLinks.map((l) => l.target_node_id).filter(Boolean) as string[]
    );
    const q = connectQuery.trim().toLowerCase();
    return allNodes.filter(
      (n) =>
        n.id !== node.id &&
        !alreadyLinkedIds.has(n.id) &&
        (!q || n.title.toLowerCase().includes(q) || n.folder_path.toLowerCase().includes(q))
    );
  }, [allNodes, node.id, outgoingLinks, connectQuery]);

  return (
    <div
      className={`sb-editor-root ${dragOverEditor ? "is-drag-over" : ""}`}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
          e.preventDefault();
          setDragOverEditor(true);
        }
      }}
      onDragLeave={() => setDragOverEditor(false)}
      onDrop={handleDrop}
      data-mode={viewMode} data-testid="brain-markdown-editor"
    >
      <input
        ref={fallbackFileInputRef}
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void importImageFileObject(file);
          e.target.value = "";
        }}
      />

      {/* Top Note Metadata & Mode Switcher */}
      <header className="sb-editor-header">
        <div className="sb-editor-meta-top">
          <div className="sb-folder-field">
            <Folder size={12} />
            <input
              type="text"
              list="sb-brain-folder-suggestions"
              className="sb-folder-input"
              placeholder="Add folder"
              value={folderDraft}
              onChange={(e) => {
                setFolderDraft(e.target.value);
                scheduleSave({ folder_path: e.target.value });
              }}
              aria-label="Note folder path"
            />
            <datalist id="sb-brain-folder-suggestions">
              {existingFolders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </div>

          <div className="sb-editor-status-cluster">
            <span className={`sb-provenance-badge is-${node.created_by}`}>
              {node.created_by === "agent" ? "Agent" : "Manual"}
            </span>
            <span className="sb-save-indicator" data-state={saveState}>
              {saveState === "saving" ? "Saving…" : saveState === "dirty" ? "Editing" : "Saved"}
            </span>
            <div className="sb-mode-segmented" role="group" aria-label="Editor view mode">
              <button
                type="button"
                className={viewMode === "write" ? "is-active" : ""}
                onClick={() => setViewMode("write")}
                title="Write Markdown"
                data-testid="brain-editor-mode-write"
              >
                <PenLine size={12} />
                <span>Write</span>
              </button>
              <button
                type="button"
                className={viewMode === "split" ? "is-active" : ""}
                onClick={() => setViewMode("split")}
                title="Split Markdown & Live Preview"
                data-testid="brain-editor-mode-split"
              >
                <Columns2 size={12} />
                <span>Split</span>
              </button>
              <button
                type="button"
                className={viewMode === "preview" ? "is-active" : ""}
                onClick={() => setViewMode("preview")}
                title="Read Preview"
                data-testid="brain-editor-mode-preview"
              >
                <Eye size={12} />
                <span>Read</span>
              </button>
            </div>
            <button
              type="button"
              className="sb-icon-btn is-danger"
              title="Delete note"
              aria-label="Delete note"
              onClick={() => onDeleteNode(node.id)}
              data-testid="brain-editor-delete-node-btn"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        <input
          type="text"
          className="sb-editor-title-input"
          placeholder="Untitled page"
          value={titleDraft}
          onChange={(e) => {
            setTitleDraft(e.target.value);
            scheduleSave({ title: e.target.value });
          }}
          aria-label="Page title"
          data-testid="brain-editor-title-input"
        />

        {/* Tag Chips Strip */}
        <div className="sb-editor-tags-row">
          {tagsDraft.map((tag) => (
            <span key={tag} className="sb-tag-chip">
              <Hash size={10} />
              <span>{tag}</span>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => handleRemoveTag(tag)}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          {addingTag ? (
            <input
              type="text"
              className="sb-tag-inline-input"
              placeholder="tag-name"
              autoFocus
              value={newTagInput}
              onChange={(e) => setNewTagInput(e.target.value)}
              onBlur={handleAddTag}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  handleAddTag();
                } else if (e.key === "Escape") {
                  setAddingTag(false);
                  setNewTagInput("");
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="sb-add-tag-btn"
              onClick={() => setAddingTag(true)}
            >
              <Plus size={11} /> Add tag
            </button>
          )}
        </div>
      </header>

      {/* Markdown Formatting Toolbar */}
      <div className="sb-editor-toolbar" role="toolbar" aria-label="Markdown formatting">
        <button
          type="button"
          title="Heading 1"
          onClick={() => insertAtSelection("# ", "", "Heading")}
        >
          <Heading1 size={14} />
        </button>
        <button
          type="button"
          title="Heading 2"
          onClick={() => insertAtSelection("## ", "", "Section")}
        >
          <Heading2 size={14} />
        </button>
        <button
          type="button"
          title="Bold (Ctrl+B)"
          onClick={() => insertAtSelection("**", "**", "bold")}
        >
          <Bold size={14} />
        </button>
        <button
          type="button"
          title="Italic (Ctrl+I)"
          onClick={() => insertAtSelection("*", "*", "italic")}
        >
          <Italic size={14} />
        </button>
        <span className="sb-toolbar-sep" />
        <button
          type="button"
          title="Insert [[WikiLink]]"
          onClick={() => {
            if (viewMode === "preview") setViewMode("split");
            const el = textareaRef.current;
            const pos = el?.selectionStart ?? mdDraft.length;
            insertAtSelection("[[", "", "");
            requestAnimationFrame(() => {
              setWikiMenu({ start: pos, query: "" });
              setWikiActiveIdx(0);
            });
          }}
          data-testid="brain-toolbar-wikilink-btn"
        >
          <Link2 size={14} />
          <span>[[Link]]</span>
        </button>
        <button
          type="button"
          title="Callout (> [!NOTE])"
          onClick={() =>
            insertAtSelection("\n> [!NOTE] Key Insight\n> ", "\n", "Synthesize key takeaway…")
          }
        >
          <MessageSquareQuote size={14} />
        </button>
        <button
          type="button"
          title="Task List (- [ ])"
          onClick={() => insertAtSelection("\n- [ ] ", "", "Action item")}
        >
          <CheckSquare size={14} />
        </button>
        <button
          type="button"
          title="Code Block"
          onClick={() => insertAtSelection("\n```ts\n", "\n```\n", "// code")}
        >
          <Code2 size={14} />
        </button>
        <button
          type="button"
          title="Markdown Table"
          onClick={() =>
            insertAtSelection(
              "\n| Concept | Mechanism | Relation |\n| --- | --- | --- |\n| ",
              " |  |  |\n",
              "Item"
            )
          }
        >
          <Table size={14} />
        </button>
        <span className="sb-toolbar-sep" />
        <button
          type="button"
          title="Import or paste image"
          onClick={() => void handleToolbarPickImage()}
          disabled={importingImage}
          data-testid="brain-toolbar-image-btn"
        >
          <ImagePlus size={14} />
          <span>{importingImage ? "Importing…" : "Image"}</span>
        </button>
      </div>

      {/* Main Write / Split / Read Preview Workspace */}
      <div className={`sb-editor-panes is-${viewMode}`}>
        {(viewMode === "write" || viewMode === "split") && (
          <div className="sb-write-pane">
            <textarea
              ref={textareaRef}
              className="sb-markdown-textarea scroller"
              placeholder="Write in Markdown… Type [[ to link any concept on the graph, #tag to categorize, or paste/drop an image."
              value={mdDraft}
              onChange={handleTextareaChange}
              onKeyDown={handleTextareaKeyDown}
              onPaste={handlePaste}
              onClick={(e) => {
                const caret = e.currentTarget.selectionStart ?? 0;
                setWikiMenu(detectActiveWikiQuery(mdDraft, caret));
              }}
              spellCheck
              data-testid="brain-markdown-textarea"
            />

            {/* Live [[ WikiLink Autocomplete Popover */}
            {wikiMenu && (
              <div className="sb-wikilink-popover" data-testid="brain-wikilink-popover">
                <div className="sb-wikilink-popover-head">
                  <Network size={12} />
                  <span>Link to a page</span>
                  <button
                    type="button"
                    className="sb-icon-btn is-xs"
                    onClick={() => setWikiMenu(null)}
                    aria-label="Close autocomplete"
                  >
                    <X size={12} />
                  </button>
                </div>
                <div className="sb-wikilink-list scroller">
                  {wikiCandidates.map((cand, idx) => (
                    <button
                      key={cand.id}
                      type="button"
                      className={`sb-wikilink-option ${idx === wikiActiveIdx ? "is-active" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void completeWikiLink(cand.title, false);
                      }}
                    >
                      <span className="sb-wikilink-opt-title">{cand.title}</span>
                      {cand.folder_path && (
                        <span className="sb-wikilink-opt-folder">{cand.folder_path}</span>
                      )}
                    </button>
                  ))}

                  {!exactWikiMatchExists && wikiMenu.query.trim() && (
                    <button
                      type="button"
                      className={`sb-wikilink-option is-create ${
                        wikiActiveIdx === wikiCandidates.length ? "is-active" : ""
                      }`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void completeWikiLink(wikiMenu.query.trim(), true);
                      }}
                    >
                      <Plus size={12} />
                      <span>Create &amp; link &ldquo;{wikiMenu.query.trim()}&rdquo;</span>
                    </button>
                  )}

                  {wikiCandidates.length === 0 && !wikiMenu.query.trim() && (
                    <div className="sb-wikilink-empty">
                      Type a concept title to create and link a new node…
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {(viewMode === "preview" || viewMode === "split") && (
          <div
            className="sb-preview-pane scroller"
            onClick={(e) => void handlePreviewClick(e)}
            data-testid="brain-markdown-preview"
          >
            {renderedHtml ? (
              <div
                className="sb-markdown-rendered"
                dangerouslySetInnerHTML={{ __html: mediaHtml(renderedHtml) }}
              />
            ) : (
              <div className="sb-preview-placeholder">
                <FileCode2 size={18} />
                <p>This page is blank.</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Connections & Backlinks Inspector */}
      <details className="cp-links"><summary>Page connections</summary><footer className="sb-connections-inspector" data-testid="brain-connections-inspector">
        <div className="sb-inspector-header">
          <span className="sb-inspector-title">
            <Network size={12} /> Synaptic Connections
          </span>

          <div className="sb-connect-picker-wrap">
            <button
              type="button"
              className="sb-btn is-subtle is-xs"
              onClick={() => setConnectDropdownOpen((v) => !v)}
              data-testid="brain-connect-another-btn"
            >
              <Plus size={11} /> Link another node…
            </button>

            {connectDropdownOpen && (
              <div className="sb-connect-dropdown" data-testid="brain-connect-dropdown">
                <div className="sb-connect-dropdown-search">
                  <input
                    type="text"
                    placeholder="Filter or type new node title…"
                    autoFocus
                    value={connectQuery}
                    onChange={(e) => setConnectQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setConnectDropdownOpen(false);
                    }}
                  />
                </div>
                <div className="sb-connect-dropdown-list scroller">
                  {connectableNodes.slice(0, 10).map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => {
                        setConnectDropdownOpen(false);
                        setConnectQuery("");
                        void onConnectToNode(target.id);
                      }}
                    >
                      <span>{target.title}</span>
                      {target.folder_path && <small>{target.folder_path}</small>}
                    </button>
                  ))}
                  {connectQuery.trim() &&
                    !nodesByTitleLower.has(connectQuery.trim().toLowerCase()) && (
                      <button
                        type="button"
                        className="is-create"
                        onClick={async () => {
                          const titleToMake = connectQuery.trim();
                          setConnectDropdownOpen(false);
                          setConnectQuery("");
                          const created = await onCreateAndLinkNode(titleToMake);
                          if (created) {
                            await onConnectToNode(created.id);
                          }
                        }}
                      >
                        <Plus size={12} /> Create &amp; connect &ldquo;{connectQuery.trim()}&rdquo;
                      </button>
                    )}
                  {connectableNodes.length === 0 && !connectQuery.trim() && (
                    <div className="sb-connect-empty">All existing nodes are linked.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="sb-inspector-columns">
          {/* Outgoing Links */}
          <div className="sb-inspector-col">
            <div className="sb-inspector-col-label">
              Outgoing <span>{outgoingLinks.length}</span>
            </div>
            {outgoingLinks.length === 0 ? (
              <p className="sb-inspector-empty">No outgoing [[WikiLinks]] yet.</p>
            ) : (
              <div className="sb-link-pills">
                {outgoingLinks.map((link) => {
                  const targetNode = link.target_node_id
                    ? nodesById.get(link.target_node_id) ?? null
                    : null;
                  return targetNode ? (
                    <span key={link.id} className="sb-synapse-pill is-resolved">
                      <button
                        type="button"
                        className="sb-synapse-jump"
                        onClick={async () => {
                          await flushPendingSave();
                          onSelectOrOpenNode(targetNode.id);
                        }}
                      >
                        <span>{targetNode.title}</span>
                        <ArrowUpRight size={11} />
                      </button>
                      <button
                        type="button"
                        className="sb-synapse-unlink"
                        title="Disconnect link"
                        aria-label={`Disconnect ${targetNode.title}`}
                        onClick={async()=>{if(await confirmRemoval("Remove this connection?"))await onDisconnectNode(targetNode.id);}}
                      >
                        <Unlink size={10} />
                      </button>
                    </span>
                  ) : (
                    <span key={link.id} className="sb-synapse-pill is-phantom">
                      <button
                        type="button"
                        className="sb-synapse-jump"
                        title={`Create "${link.target_title}"`}
                        onClick={async () => {
                          const created = await onCreateAndLinkNode(link.target_title);
                          if (created) {
                            await flushPendingSave();
                            onSelectOrOpenNode(created.id);
                          }
                        }}
                      >
                        <span>{link.target_title}</span>
                        <small>+ Create</small>
                      </button>
                      <button
                        type="button"
                        className="sb-synapse-unlink"
                        title="Remove link"
                        aria-label={`Remove ${link.target_title}`}
                        onClick={async()=>{if(await confirmRemoval("Remove this connection?"))await onDisconnectNode(link.target_title);}}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Incoming Backlinks */}
          <div className="sb-inspector-col">
            <div className="sb-inspector-col-label">
              Backlinks <span>{incomingBacklinks.length}</span>
            </div>
            {incomingBacklinks.length === 0 ? (
              <p className="sb-inspector-empty">No incoming backlinks yet.</p>
            ) : (
              <div className="sb-backlink-list scroller">
                {incomingBacklinks.map(({ link, sourceNode, snippet }) => (
                  <button
                    key={link.id}
                    type="button"
                    className="sb-backlink-card"
                    onClick={async () => {
                      await flushPendingSave();
                      onSelectOrOpenNode(sourceNode.id);
                    }}
                  >
                    <div className="sb-backlink-card-top">
                      <strong>{sourceNode.title}</strong>
                      {sourceNode.folder_path && <span>{sourceNode.folder_path}</span>}
                      <ArrowUpRight size={12} />
                    </div>
                    {snippet && <p className="sb-backlink-snippet">{snippet}</p>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </footer></details>
    </div>
  );
}
