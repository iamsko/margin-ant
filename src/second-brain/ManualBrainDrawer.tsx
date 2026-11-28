import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { BrainMarkdownEditor } from "./BrainMarkdownEditor";
import type { BrainLink, BrainNode } from "./types";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface ManualBrainDrawerProps {
  open: boolean;
  brainName: string;
  nodes: BrainNode[];
  links: BrainLink[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onCreateNode: (input: { title: string; folder_path?: string }) => Promise<BrainNode | null>;
  onSaveNode: (
    nodeId: string,
    patch: {
      title?: string;
      folder_path?: string;
      content_md?: string;
      tags?: string[];
    }
  ) => Promise<void>;
  onDeleteNode: (nodeId: string) => void;
  onConnectNodes: (sourceNodeId: string, targetNodeId: string) => Promise<void>;
  onDisconnectNodes: (sourceNodeId: string, targetNodeIdOrTitle: string) => Promise<void>;
  onClose: () => void;
}

export function ManualBrainDrawer({
  open,
  brainName,
  nodes,
  links,
  selectedNodeId,
  onSelectNode,
  onCreateNode,
  onSaveNode,
  onDeleteNode,
  onConnectNodes,
  onDisconnectNodes,
  onClose,
}: ManualBrainDrawerProps) {
  const [explorerVisible, setExplorerVisible] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [creatingNote, setCreatingNote] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newFolder, setNewFolder] = useState("");

  const activeNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null,
    [nodes, selectedNodeId]
  );

  const degreeByNode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of links) {
      counts.set(l.source_node_id, (counts.get(l.source_node_id) ?? 0) + 1);
      if (l.target_node_id) {
        counts.set(l.target_node_id, (counts.get(l.target_node_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [links]);

  const existingFolders = useMemo(() => {
    const set = new Set<string>(["MOCs", "Concepts", "Research", "Syntheses"]);
    for (const n of nodes) {
      if (n.folder_path.trim()) set.add(n.folder_path.trim());
    }
    return Array.from(set).sort(collator.compare);
  }, [nodes]);

  const groupedExplorer = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = nodes.filter(
      (n) =>
        !q ||
        n.title.toLowerCase().includes(q) ||
        n.folder_path.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)) ||
        n.excerpt.toLowerCase().includes(q)
    );

    const groups = new Map<string, BrainNode[]>();
    for (const n of filtered) {
      const folderKey = n.folder_path.trim() || "";
      const list = groups.get(folderKey) ?? [];
      list.push(n);
      groups.set(folderKey, list);
    }

    const sortedEntries = Array.from(groups.entries()).sort(([a], [b]) => {
      if (!a && b) return -1;
      if (a && !b) return 1;
      return collator.compare(a, b);
    });

    for (const [, list] of sortedEntries) {
      list.sort((a, b) => collator.compare(a.title, b.title));
    }
    return sortedEntries;
  }, [nodes, searchQuery]);

  if (!open) return null;

  const handleSubmitNewNote = async () => {
    const title = newTitle.trim() || "Untitled Concept";
    const created = await onCreateNode({
      title,
      folder_path: newFolder.trim(),
    });
    setCreatingNote(false);
    setNewTitle("");
    if (created) {
      onSelectNode(created.id);
    }
  };

  return (
    <aside
      className={`sb-manual-drawer ${explorerVisible ? "has-explorer" : "is-editor-only"}`}
      aria-label="Manual Notes & Markdown Studio"
      data-testid="manual-brain-drawer"
    >
      {/* Top Studio Strip */}
      <div className="sb-drawer-topbar">
        <div className="sb-drawer-topbar-left">
          <button
            type="button"
            className="sb-icon-btn"
            title={explorerVisible ? "Hide note explorer" : "Show note explorer"}
            aria-label={explorerVisible ? "Hide note explorer" : "Show note explorer"}
            onClick={() => setExplorerVisible((v) => !v)}
          >
            {explorerVisible ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>
          <span className="sb-drawer-title">Manual Studio</span>
          <span className="sb-drawer-sub">{brainName}</span>
        </div>

        <div className="sb-drawer-topbar-right">
          <button
            type="button"
            className="sb-btn is-primary is-xs"
            onClick={() => {
              setExplorerVisible(true);
              setCreatingNote(true);
            }}
            data-testid="manual-drawer-new-note-btn"
          >
            <Plus size={12} /> New Note
          </button>
          <button
            type="button"
            className="sb-icon-btn"
            title="Close Manual Studio"
            aria-label="Close Manual Studio"
            onClick={onClose}
            data-testid="manual-drawer-close-btn"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="sb-drawer-body">
        {/* Left Folder & Note Explorer */}
        {explorerVisible && (
          <div className="sb-explorer-pane">
            <div className="sb-explorer-search">
              <Search size={13} />
              <input
                type="search"
                placeholder="Filter notes or #tags…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search brain notes"
                data-testid="manual-drawer-search"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="sb-icon-btn is-xs"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear filter"
                >
                  <X size={11} />
                </button>
              )}
            </div>

            {creatingNote && (
              <div className="sb-inline-create-box" data-testid="manual-drawer-create-form">
                <input
                  type="text"
                  className="sb-input is-compact"
                  placeholder="Note title…"
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitNewNote();
                    } else if (e.key === "Escape") {
                      setCreatingNote(false);
                    }
                  }}
                  data-testid="manual-drawer-new-title-input"
                />
                <input
                  type="text"
                  list="sb-drawer-folders"
                  className="sb-input is-compact"
                  placeholder="Folder (optional, e.g. Concepts)"
                  value={newFolder}
                  onChange={(e) => setNewFolder(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitNewNote();
                    }
                  }}
                />
                <datalist id="sb-drawer-folders">
                  {existingFolders.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
                <div className="sb-inline-create-actions">
                  <button
                    type="button"
                    className="sb-btn is-primary is-xs"
                    onClick={() => void handleSubmitNewNote()}
                    data-testid="manual-drawer-confirm-create-btn"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    className="sb-btn is-ghost is-xs"
                    onClick={() => setCreatingNote(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="sb-explorer-tree scroller">
              {groupedExplorer.length === 0 ? (
                <div className="sb-explorer-empty">
                  <p>{searchQuery ? "No matching notes." : "No notes in this brain yet."}</p>
                  {!searchQuery && !creatingNote && (
                    <button
                      type="button"
                      className="sb-btn is-subtle is-xs"
                      onClick={() => setCreatingNote(true)}
                    >
                      <FilePlus2 size={12} /> Create First Note
                    </button>
                  )}
                </div>
              ) : (
                groupedExplorer.map(([folderName, folderNodes]) => {
                  const key = folderName || "__root__";
                  const collapsed = Boolean(collapsedFolders[key]);
                  return (
                    <div key={key} className="sb-explorer-group">
                      <button
                        type="button"
                        className="sb-explorer-folder-row"
                        onClick={() =>
                          setCollapsedFolders((prev) => ({ ...prev, [key]: !prev[key] }))
                        }
                      >
                        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <Folder size={12} />
                        <span>{folderName || "Root"}</span>
                        <small>{folderNodes.length}</small>
                      </button>

                      {!collapsed && (
                        <ul className="sb-explorer-note-list">
                          {folderNodes.map((n) => {
                            const isSelected = activeNode?.id === n.id;
                            const deg = degreeByNode.get(n.id) ?? 0;
                            return (
                              <li key={n.id} className={isSelected ? "is-selected" : ""}>
                                <button
                                  type="button"
                                  className="sb-explorer-note-btn"
                                  onClick={() => onSelectNode(n.id)}
                                  data-testid={`manual-drawer-note-${n.id}`}
                                >
                                  <FileText size={12} />
                                  <span className="sb-explorer-note-title">{n.title}</span>
                                  {deg > 0 && <span className="sb-explorer-deg">{deg}</span>}
                                </button>
                                <button
                                  type="button"
                                  className="sb-explorer-del-btn"
                                  title={`Delete ${n.title}`}
                                  aria-label={`Delete ${n.title}`}
                                  onClick={() => onDeleteNode(n.id)}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Right Markdown + Preview Studio */}
        <div className="sb-drawer-editor-host">
          {activeNode ? (
            <BrainMarkdownEditor
              node={activeNode}
              allNodes={nodes}
              links={links}
              existingFolders={existingFolders}
              onSaveNode={onSaveNode}
              onSelectOrOpenNode={onSelectNode}
              onCreateAndLinkNode={async (targetTitle) => {
                return onCreateNode({ title: targetTitle, folder_path: activeNode.folder_path });
              }}
              onConnectToNode={async (targetNodeId) => {
                await onConnectNodes(activeNode.id, targetNodeId);
              }}
              onDisconnectNode={async (targetNodeIdOrTitle) => {
                await onDisconnectNodes(activeNode.id, targetNodeIdOrTitle);
              }}
              onDeleteNode={onDeleteNode}
            />
          ) : (
            <div className="sb-drawer-empty-editor">
              <FilePlus2 size={24} />
              <h3>Blank Manual Studio</h3>
              <p>
                Create your first Markdown note to begin building your graph manually, or connect an
                MCP agent to synthesize notes automatically.
              </p>
              <button
                type="button"
                className="sb-btn is-primary is-sm"
                onClick={() => {
                  setExplorerVisible(true);
                  setCreatingNote(true);
                }}
              >
                <Plus size={14} /> Create First Note
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
