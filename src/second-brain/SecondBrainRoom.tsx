import { HoldDelete } from "../components/HoldDelete";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ArrowLeft, ArrowUpRight, BookOpen, MoreHorizontal, Pencil, Plus, Search, Settings2, Trash2, X } from "lucide-react";

import {
  connectBrainNodes,
  createBrainNode,
  createSecondBrain,
  deleteBrainNode,
  deleteSecondBrain,
  disconnectBrainNodes,
  exportSecondBrainZip,
  getMcpServerStatus,
  getSecondBrainSnapshot,
  listSecondBrains,
  pingMcpServer,

  setMcpServerEnabled,
  setMcpServerPort,
  setSecondBrainAiAccess,
  subscribeSecondBrainChanges,
  updateBrainNode,
  updateSecondBrain,
} from "./api";
import { BrainMarkdownEditor } from "./BrainMarkdownEditor";
import { TextPromptModal } from "../components/TextPromptModal";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { McpConnectModal } from "./McpConnectModal";

import {
  BRAIN_ACCENT_PALETTE,

  type BrainNode,
  type McpServerStatus,

  type SecondBrain,
  type SecondBrainSnapshot,
} from "./types";

import "./second-brain.css";

const DEFAULT_MCP_STATUS: McpServerStatus = {
  enabled: true,
  running: true,
  host: "127.0.0.1",
  port: 38475,
  http_base_url: "http://127.0.0.1:38475",
  stdio_script_path: "folio-brain-mcp.mjs",
  total_requests: 0,
  last_request_at: null,
  last_client_name: null,
  last_error: null,
};

import "./commonplace.css";

export interface SecondBrainRoomProps {
  active?: boolean;
  onBrainOpenChange?: (open: boolean) => void;
}

export function SecondBrainRoom({ active = true, onBrainOpenChange }: SecondBrainRoomProps) {
  const [brains, setBrains] = useState<SecondBrain[]>([]);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus>(DEFAULT_MCP_STATUS);
  const [loadingHub, setLoadingHub] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  // Opened Brain Workspace state
  const [openedBrainId, setOpenedBrainId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SecondBrainSnapshot | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pageForm, setPageForm] = useState(false);
  const [deletePage, setDeletePage] = useState<BrainNode | null>(null);
  const [newPageId, setNewPageId] = useState<string | null>(null);
  const [mobileIndex, setMobileIndex] = useState(false);
  const openedRef = useRef<string | null>(null);
  const formBusy = useRef(false);
  // Modals & Dialogs
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [mcpModalBrainId, setMcpModalBrainId] = useState<string | null>(null);

  const [brainFormMode, setBrainFormMode] = useState<"create" | "edit" | null>(null);
  const [editingBrain, setEditingBrain] = useState<SecondBrain | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formAccent, setFormAccent] = useState<string>(BRAIN_ACCENT_PALETTE[0].hex);
  const [formAiAccess, setFormAiAccess] = useState(true);

  const [confirmDeleteBrain, setConfirmDeleteBrain] = useState<SecondBrain | null>(null);
  const [openMenuBrainId, setOpenMenuBrainId] = useState<string | null>(null);

  const onBrainOpenChangeRef = useRef(onBrainOpenChange);
  onBrainOpenChangeRef.current = onBrainOpenChange;

  useEffect(() => {
    onBrainOpenChangeRef.current?.(Boolean(openedBrainId));
  }, [openedBrainId]);

  useEffect(() => {
    return () => {
      onBrainOpenChangeRef.current?.(false);


    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Dismiss card overflow menu on outside click
  useEffect(() => {
    if (!openMenuBrainId) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".sb-card-menu-wrap")) {
        setOpenMenuBrainId(null);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [openMenuBrainId]);

  const refreshHub = useCallback(async () => {
    try {
      const [brainRows, status] = await Promise.all([
        listSecondBrains(),
        getMcpServerStatus(),
      ]);
      setBrains(brainRows);
      setMcpStatus(status);
    } catch (error) {
      setNotice(String(error));
    } finally {
      setLoadingHub(false);
    }
  }, []);

  const refreshOpenedBrain = useCallback(async (brainId: string) => {
    try {
      const snap = await getSecondBrainSnapshot(brainId);
      if (openedRef.current !== brainId) return;
      snapshotRef.current = snap;
      setSnapshot(snap);
      setBrains((prev) =>
        prev.map((b) => (b.id === snap.brain.id ? snap.brain : b))
      );
    } catch (error) {
      if (openedRef.current === brainId) {
        setNotice(String(error));
        if (!snapshotRef.current) { openedRef.current = null; setOpenedBrainId(null); }
      }
    }
  }, []);



  // Refresh when room becomes active
  useEffect(() => {
    if (!active) return;
    void refreshHub();
    if (openedBrainId) {
      void refreshOpenedBrain(openedBrainId);
    }
  }, [active, openedBrainId, refreshHub, refreshOpenedBrain]);

  // Real-Time Live Sync via Tauri event + gentle focus/active polling
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void subscribeSecondBrainChanges((payload) => {
      if (cancelled) return;
      void refreshHub();
      if (openedBrainId && payload.brain_id === openedBrainId) {
        void refreshOpenedBrain(openedBrainId);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    const onFocus = () => {
      if (!active) return;
      void refreshHub();
      if (openedBrainId) void refreshOpenedBrain(openedBrainId);
    };
    window.addEventListener("focus", onFocus);

    let pollTimer = 0;
    if (active && mcpStatus.running) {
      pollTimer = window.setInterval(() => {
        if (document.hidden) return;
        if (openedBrainId) {
          void refreshOpenedBrain(openedBrainId);
        } else {
          void refreshHub();
        }
      }, 3800);
    }

    return () => {
      cancelled = true;
      unlisten?.();
      window.removeEventListener("focus", onFocus);
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [active, openedBrainId, mcpStatus.running, refreshHub, refreshOpenedBrain]);

  const handleOpenBrain = useCallback(async (brain: SecondBrain) => {
    openedRef.current = brain.id;
    setOpenedBrainId(brain.id);
    snapshotRef.current = null;
    setSnapshot(null);
    setSelectedNodeId(null);
    setNewPageId(null);
    setMobileIndex(false);
    setQuery("");
    setOpenMenuBrainId(null);

  }, []);

  const handleCloseBrainToHub = useCallback(() => {
    openedRef.current = null;
    setOpenedBrainId(null);
    snapshotRef.current = null;
    setSnapshot(null);
    setSelectedNodeId(null);
    setQuery("");
    void refreshHub();
  }, [refreshHub]);

  // MCP Master & Per-Brain AI Access Switches
  const handleToggleMcpServer = useCallback(async (enabled: boolean) => {
    const nextStatus = await setMcpServerEnabled(enabled);
    setMcpStatus(nextStatus);
  }, []);

  const handleChangeMcpPort = useCallback(async (port: number) => {
    const nextStatus = await setMcpServerPort(port);
    setMcpStatus(nextStatus);
    setNotice(`MCP Server port updated to ${nextStatus.port}`);
  }, []);

  const handleToggleBrainAiAccess = useCallback(
    async (brainId: string, enabled: boolean) => {
      const updated = await setSecondBrainAiAccess(brainId, enabled);
      setBrains((prev) => prev.map((b) => (b.id === brainId ? updated : b)));
      setSnapshot((prev) =>
        prev && prev.brain.id === brainId ? { ...prev, brain: updated } : prev
      );
    },
    []
  );

  // Create / Rename Brain Dialog Handlers
  const openCreateBrainDialog = () => {
    setBrainFormMode("create");
    setEditingBrain(null);
    setFormName("");
    setFormDesc("");
    setFormAccent(BRAIN_ACCENT_PALETTE[0].hex);
    setFormAiAccess(true);
  };

  const openEditBrainDialog = (brain: SecondBrain) => {
    setBrainFormMode("edit");
    setEditingBrain(brain);
    setFormName(brain.name);
    setFormDesc(brain.description);
    setFormAccent(brain.accent_color || BRAIN_ACCENT_PALETTE[0].hex);
    setFormAiAccess(brain.ai_access_enabled);
    setOpenMenuBrainId(null);
  };

  const submitNotebook = async () => {
    const trimmedName = formName.trim() || "Untitled notebook";
    if (brainFormMode === "create") {
      const created = await createSecondBrain({
        name: trimmedName,
        description: formDesc.trim(),
        accent_color: formAccent,
        ai_access_enabled: formAiAccess,
      });
      setBrains((prev) => [created, ...prev]);
      setBrainFormMode(null);
      await handleOpenBrain(created);
    } else if (brainFormMode === "edit" && editingBrain) {
      const updated = await updateSecondBrain({
        id: editingBrain.id,
        name: trimmedName,
        description: formDesc.trim(),
        accent_color: formAccent,
      });
      setBrains((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setSnapshot((prev) =>
        prev && prev.brain.id === updated.id ? { ...prev, brain: updated } : prev
      );
      setBrainFormMode(null);
      setEditingBrain(null);
    }
  };

  const handleSubmitBrainForm = async () => {
    if (formBusy.current || !formName.trim()) return;
    formBusy.current = true;
    try { await run(submitNotebook); } finally { formBusy.current = false; }
  };
  const handleConfirmDeleteBrain = async () => {
    if (!confirmDeleteBrain) return;
    const targetId = confirmDeleteBrain.id;
    await deleteSecondBrain(targetId);
    setConfirmDeleteBrain(null);
    setBrains((prev) => prev.filter((b) => b.id !== targetId));
    if (openedBrainId === targetId) {
      handleCloseBrainToHub();
    }
  };

  const handleExportBrainZip = async (brain: SecondBrain) => {
    setOpenMenuBrainId(null);
    const savedPath = await exportSecondBrainZip(brain.id, brain.name);
    if (savedPath) {
      setNotice(`Exported "${brain.name}" archive`);
    }
  };

  // Inside Opened Brain — Node & Graph Mutations
  const handleCreateNode = useCallback(
    async (input: { title: string; folder_path?: string }): Promise<BrainNode | null> => {
      if (!openedBrainId) return null;
      const created = await createBrainNode({
        brain_id: openedBrainId,
        title: input.title,
        folder_path: input.folder_path ?? "",
        content_md: "",
      });
      await refreshOpenedBrain(openedBrainId);
      setSelectedNodeId(created.id);
      return created;
    },
    [openedBrainId, refreshOpenedBrain]
  );

  const handleSaveNode = useCallback(
    async (
      nodeId: string,
      patch: {
        title?: string;
        folder_path?: string;
        content_md?: string;
        tags?: string[];
      }
    ) => {
      if (!openedBrainId) return;
      await updateBrainNode({
        id: nodeId,
        ...patch,
      });
      await refreshOpenedBrain(openedBrainId);
    },
    [openedBrainId, refreshOpenedBrain]
  );

  const handleDeleteNode = useCallback(
    async (nodeId: string) => {
      if (!openedBrainId) return;
      await deleteBrainNode(nodeId);
      if (selectedNodeId === nodeId) {
        setSelectedNodeId(null);
      }
      await refreshOpenedBrain(openedBrainId);
    },
    [openedBrainId, selectedNodeId, refreshOpenedBrain]
  );

  const handleConnectNodes = useCallback(
    async (sourceNodeId: string, targetNodeId: string) => {
      if (!openedBrainId || sourceNodeId === targetNodeId) return;
      await connectBrainNodes(openedBrainId, sourceNodeId, targetNodeId);
      await refreshOpenedBrain(openedBrainId);
    },
    [openedBrainId, refreshOpenedBrain]
  );

  const handleDisconnectNodes = useCallback(
    async (sourceNodeId: string, targetNodeIdOrTitle: string) => {
      if (!openedBrainId) return;
      await disconnectBrainNodes(openedBrainId, sourceNodeId, targetNodeIdOrTitle);
      await refreshOpenedBrain(openedBrainId);
    },
    [openedBrainId, refreshOpenedBrain]
  );

  const activeBrain = snapshot?.brain ?? brains.find(b => b.id === openedBrainId);
  const pages = snapshot?.nodes ?? [];
  const selectedPage = pages.find(n => n.id === selectedNodeId) ?? pages[0];
  const folders = useMemo(() => Array.from(new Set((snapshot?.nodes ?? []).map(n => n.folder_path).filter(Boolean))).sort(), [snapshot]);
  const search = query.trim().toLocaleLowerCase();
  const visiblePages = pages.filter(n => [n.title, n.folder_path, n.excerpt, ...n.tags].some(value => value?.toLocaleLowerCase().includes(search)));
  const choosePage = (id: string) => { setSelectedNodeId(id); setMobileIndex(false); };
  function manageAgents(id: string | null) { setOpenMenuBrainId(null); setMcpModalBrainId(id); setMcpModalOpen(true); }
  async function run(action: () => Promise<unknown>) {
    try { await action(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  async function newPage(title: string) {
    if (formBusy.current) return;
    formBusy.current = true;
    try {
      const page = await handleCreateNode({title});
      if (page) { setNewPageId(page.id); choosePage(page.id); setQuery(""); setPageForm(false); }
    } finally { formBusy.current = false; }
  }
  function collectionMenu(brain: SecondBrain) {
    return <div className="sb-card-menu-wrap cp-menu">
      <button type="button" className="cp-icon" aria-label={`Manage ${brain.name}`} aria-expanded={openMenuBrainId === brain.id}
        onClick={() => setOpenMenuBrainId(openMenuBrainId === brain.id ? null : brain.id)}><MoreHorizontal size={19}/></button>
      {openMenuBrainId === brain.id && <div className="cp-menu-list" onKeyDown={e=>{if(e.key==="Escape")setOpenMenuBrainId(null);}}>
        <button onClick={() => openEditBrainDialog(brain)}><Pencil size={14}/>Edit details</button>
        <button onClick={() => manageAgents(brain.id)}><Settings2 size={14}/>Agent settings</button>
        <button onClick={() => void run(() => handleExportBrainZip(brain))}><ArrowDownToLine size={14}/>Export</button>
        <button onClick={() => {setConfirmDeleteBrain(brain);setOpenMenuBrainId(null);}}><Trash2 size={14}/>Delete</button>
      </div>}
    </div>;
  }

  return (<div className={`sb-room cp-room ${openedBrainId ? "is-workspace-open" : "is-hub"}`} data-testid="second-brain-room">
    {notice && <div className="sb-toast" role="status">{notice}</div>}
    {!openedBrainId ? <section className="cp-library" data-testid="second-brain-hub">
      <header className="cp-section-head"><h2>Notebooks</h2><div className="cp-actions">
        <button className="cp-secondary" onClick={() => manageAgents(null)}><Settings2 size={15}/>Agent settings</button>
        <button className="cp-primary" data-testid="new-second-brain-btn" onClick={openCreateBrainDialog}><Plus size={15}/>New notebook</button>
      </div></header>
      {loadingHub ? <p role="status">Opening notebooks…</p> : !brains.length ? <div className="cp-blank"><BookOpen size={25}/><h3>A place for your first page.</h3><p>Create a notebook to start writing.</p></div> :
        <ul className="cp-books">{brains.map(brain=><li key={brain.id}>
          <button className="cp-book" data-testid={`brain-open-btn-${brain.id}`} onClick={() => void handleOpenBrain(brain)}>
            <span className="cp-spine" style={{backgroundColor:brain.accent_color}}/><span className="cp-book-text"><strong>{brain.name}</strong>
              {brain.description && <span>{brain.description}</span>}</span>
            <span className="cp-book-count">{brain.node_count} {brain.node_count===1?"page":"pages"}</span><ArrowUpRight size={18}/>
          </button>{collectionMenu(brain)}
        </li>)}</ul>}
    </section> : <section className="cp-work" data-testid="second-brain-workspace">
      <header className="cp-top"><button className="cp-secondary" onClick={handleCloseBrainToHub} data-testid="brain-back-btn"><ArrowLeft size={15}/>Notebooks</button>
        {activeBrain && <><h1>{activeBrain.name}</h1>{collectionMenu(activeBrain)}</>}</header>
      {snapshot ? <div className="cp-spread" data-index-open={mobileIndex}>
        <aside className="cp-index"><header className="cp-index-head"><h2>Pages</h2><button aria-label="New page" title="New page" className="cp-icon" onClick={()=>setPageForm(true)}><Plus size={18}/></button></header>
          {pages.length>0 && <label className="cp-search"><Search size={14}/><input aria-label="Find pages" placeholder="Find a page" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
          <nav aria-label="Page index">{visiblePages.map(page=><button key={page.id} aria-current={selectedPage?.id===page.id?"page":undefined} onClick={()=>choosePage(page.id)}>
            {page.title || "Untitled page"}{page.folder_path && <small>{page.folder_path}</small>}
          </button>)}</nav>
          {search && !visiblePages.length && <p>No matching pages.</p>}
        </aside>
        <main className="cp-paper">
          <button className="cp-index-toggle cp-secondary" onClick={()=>setMobileIndex(!mobileIndex)} aria-expanded={mobileIndex}>Page index</button>
          {selectedPage ? <BrainMarkdownEditor key={selectedPage.id} node={selectedPage} initialMode={selectedPage.id===newPageId?"write":"preview"} allNodes={pages} links={snapshot.links} existingFolders={folders}
            onSaveNode={handleSaveNode} onSelectOrOpenNode={choosePage} onCreateAndLinkNode={title=>handleCreateNode({title})}
            onConnectToNode={id=>handleConnectNodes(selectedPage.id,id)} onDisconnectNode={id=>handleDisconnectNodes(selectedPage.id,id)}
            onDeleteNode={()=>setDeletePage(selectedPage)}/> :
          <div className="cp-blank"><h2>A fresh page.</h2><button className="cp-primary" onClick={()=>setPageForm(true)}><Plus size={15}/>Add a page</button></div>}
        </main>
      </div> : <p role="status">Opening notebook…</p>}
    </section>}
    <TextPromptModal open={pageForm} title="New page" label="Page title" submitLabel="Create page" onClose={()=>setPageForm(false)} onSubmit={title=>void run(()=>newPage(title))}/>
    <ConfirmDialog open={!!deletePage} title="Delete page?" description={`“${deletePage?.title ?? ""}” will be permanently deleted.`} onCancel={()=>setDeletePage(null)} onConfirm={()=>void run(async()=>{if(deletePage)await handleDeleteNode(deletePage.id);setDeletePage(null);})}/>
      <McpConnectModal
        open={mcpModalOpen}
        brains={brains}
        initialBrainId={mcpModalBrainId ?? openedBrainId}
        mcpStatus={mcpStatus}
        onToggleMcpServer={handleToggleMcpServer}
        onChangeMcpPort={handleChangeMcpPort}
        onToggleBrainAiAccess={handleToggleBrainAiAccess}
        onPingBrain={pingMcpServer}
        onClose={() => setMcpModalOpen(false)}
      />

      {brainFormMode && (
        <div
          className="sb-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setBrainFormMode(null);
          }}
        >
          <div
            className="sb-modal sb-create-brain-modal"
            role="dialog"
            aria-modal="true"
            aria-label={brainFormMode === "create" ? "New notebook" : "Edit notebook"}
            data-testid="brain-form-modal"
          >
            <header className="sb-modal-header">
              <div className="sb-modal-title-group">

                <h2>
                  {brainFormMode === "create" ? "New notebook" : "Edit notebook"}
                </h2>
              </div>
              <button
                type="button"
                className="sb-icon-btn"
                onClick={() => setBrainFormMode(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </header>

            <div className="sb-modal-body">
              <div className="sb-field">
                <label htmlFor="sb-form-name">Notebook name</label>
                <input
                  id="sb-form-name"
                  type="text"
                  className="sb-input"
                  placeholder="e.g. Systems Engineering, Bioelectricity Research…"
                  autoFocus
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitBrainForm();
                    }
                  }}
                  data-testid="brain-form-name-input"
                />
              </div>

              <div className="sb-field">
                <label htmlFor="sb-form-desc">Focus / Synthesis Scope (optional)</label>
                <textarea
                  id="sb-form-desc"
                  rows={2}
                  className="sb-textarea"
                  placeholder="Describe what your AI agent or manual studio will curate inside this brain…"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  data-testid="brain-form-desc-input"
                />
              </div>

              <div className="sb-field">
                <label>Synaptic Accent</label>
                <div className="sb-swatch-row">
                  {BRAIN_ACCENT_PALETTE.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      className={`sb-swatch-choice ${
                        formAccent.toLowerCase() === swatch.hex.toLowerCase() ? "is-selected" : ""
                      }`}
                      onClick={() => setFormAccent(swatch.hex)}
                      title={swatch.label}
                    >
                      <span
                        className="sb-swatch-circle"
                        style={{ backgroundColor: swatch.hex }}
                      />
                      <span>{swatch.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {brainFormMode === "create" && (
                <div className="sb-check-row is-standalone">
                  <div className="sb-check-meta">
                    <div>
                      <div className="sb-check-label">Allow AI Agent Access via MCP</div>
                      <p className="sb-check-sub">
                        You can change this in Agent settings.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={formAiAccess}
                    aria-label="Initial AI access"
                    className={`sb-switch ${formAiAccess ? "is-on" : ""}`}
                    onClick={() => setFormAiAccess((v) => !v)}
                    data-testid="brain-form-ai-switch"
                  >
                    <span className="sb-switch-thumb" />
                  </button>
                </div>
              )}

              <footer className="sb-modal-footer">
                <button
                  type="button"
                  className="sb-btn is-ghost"
                  onClick={() => setBrainFormMode(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="sb-btn is-primary"
                  onClick={() => void handleSubmitBrainForm()}
                  data-testid="brain-form-submit-btn"
                >
                  {brainFormMode === "create" ? "Create notebook" : "Save changes"}
                </button>
              </footer>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteBrain && (
        <div
          className="sb-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteBrain(null);
          }}
        >
          <div
            className="sb-modal sb-confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-label="Delete notebook"
            data-testid="brain-delete-confirm-modal"
          >
            <header className="sb-modal-header">
              <div className="sb-modal-title-group">

                <h2>Delete &ldquo;{confirmDeleteBrain.name}&rdquo;?</h2>
              </div>
            </header>
            <div className="sb-modal-body">
              <p className="sb-confirm-copy">
                This permanently removes all {confirmDeleteBrain.node_count} nodes and{" "}
                {confirmDeleteBrain.link_count} synaptic links inside{" "}
                <strong>{confirmDeleteBrain.name}</strong>. Your regular FolioNotes spaces remain
                untouched.
              </p>
              <footer className="sb-modal-footer">
                <button
                  type="button"
                  className="sb-btn is-ghost"
                  onClick={() => setConfirmDeleteBrain(null)}
                >
                  Cancel
                </button>
                <HoldDelete testId="brain-confirm-delete-btn" onComplete={()=>void run(handleConfirmDeleteBrain)}/>
              </footer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
