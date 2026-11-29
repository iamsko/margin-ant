import { applyGlassSolid, applyGlassWindow } from "./lib/glass";
import { GraphEditor } from "./graphs/SpaceGraphs";
import { createGraph, getGraph, type GraphRecord, type GraphSummary } from "./graphs/graphApi";
import { PaneCreateMenu } from "./components/PaneCreateMenu";
import { useCallback, useEffect, useRef, useState } from "react";
import "./styles/safety.css";
import {
  backupVaultZip,
  createFolder,
  createNote,
  deleteFolder,
  deleteNote,
  deleteSpace,
  emptyTrash,
  exportNoteMarkdown,
  exportSpaceZip,
  getAppState,
  getNote,
  listAllFolders,
  listAllNotes,
  listFolders,
  listNoteRevisions,
  listNotes,
  listSpaces,
  saveSpace,
  reorderSpaces,
  setSpaceBig,
  listStacks,
  stackSpaces,
  unstackSpace,
  dissolveStack,
  renameStack,
  listTrash,
  moveFolder,
  moveNote,
  moveNoteBefore,
  openVaultFolder,
  purgeNote,
  renameFolder,
  restoreNote,
  restoreNoteRevision,
  restoreVaultZip,
  searchNotes,
  setAppState,
  togglePinNote,
  updateNote,
} from "./lib/api";
import type {
  EditorMode,
  Folder,
  Note,
  NoteRevisionSummary,
  NoteSummary,
  OpenTab,
  SearchResult,
  Space,
  SpaceDraft,
  SpaceStack,
  ImportedMedia,
  ThemeMode,
  TrashItem,
  UpdateNotePayload,
} from "./types";
import { todayKey } from "./lib/dailyDate";
import { startReminderScheduler } from "./lib/reminders";
import { startReleaseUpdateWatcher } from "./lib/updater";
import { resolveLinkedNote } from "./lib/noteLink";
import { CommandPalette } from "./components/CommandPalette";
import { UpdateBanner } from "./components/UpdateBanner";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DailyPage, type DailyTab } from "./components/DailyPage";
import { HistoryModal } from "./components/HistoryModal";
import {
  LinkPreviewSidebar,
  type ReferenceTarget,
} from "./components/LinkPreviewSidebar";
import { MoveFolderModal, MoveNoteModal } from "./components/MoveModal";
import { NoteEditor, type NoteEditorHandle } from "./components/NoteEditor";
import { NoteTabsBar } from "./components/NoteTabsBar";
import { NotesListPane } from "./components/NotesListPane";
import { PaneResizer } from "./components/PaneResizer";
import { SpaceDialog } from "./components/SpaceDialog";
import { zoomBetween } from "./lib/spaceZoom";
import { flushSync } from "react-dom";
import { SpaceSidebar } from "./components/SpaceSidebar";
import { SpacesView } from "./components/SpacesView";
import { TextPromptModal } from "./components/TextPromptModal";
import { TagBrowser } from "./components/TagBrowser";
import { TrashModal } from "./components/TrashModal";

type PromptState =
  | { kind: "create-folder" }
  | { kind: "rename-folder"; folder: Folder }
  | { kind: "rename-note"; note: NoteSummary }
  | null;

type ConfirmState =
  | { kind: "delete-space"; space: Space }
  | { kind: "delete-folder"; folder: Folder }
  | { kind: "delete-note"; note: { id: string; title: string } }
  | { kind: "restore-vault" }
  | null;

const EDITOR_MODE_ORDER: EditorMode[] = ["rich", "markdown", "split"];
const HOME_VIEW_KEY = "folio.home-view";
const OPEN_TABS_KEY = "folio-open-tabs";

const PANE_WIDTHS_KEY = "folio-pane-widths";
const DEFAULT_SIDEBAR_WIDTH = 236;
const DEFAULT_NOTES_WIDTH = 280;
const MIN_SIDEBAR_WIDTH = 190;
const MAX_SIDEBAR_WIDTH = 420;
const MIN_NOTES_WIDTH = 240;
const MAX_NOTES_WIDTH = 560;
const MIN_EDITOR_WIDTH = 420;
const PANE_RESIZER_WIDTH = 6;

function loadPaneWidths(): { sidebar: number; notes: number } {
  try {
    const raw = window.localStorage.getItem(PANE_WIDTHS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        sidebar?: unknown;
        notes?: unknown;
      };
      const sidebar =
        typeof parsed.sidebar === "number"
          ? parsed.sidebar
          : DEFAULT_SIDEBAR_WIDTH;
      const notes =
        typeof parsed.notes === "number" ? parsed.notes : DEFAULT_NOTES_WIDTH;
      return {
        sidebar: Math.min(
          MAX_SIDEBAR_WIDTH,
          Math.max(MIN_SIDEBAR_WIDTH, sidebar)
        ),
        notes: Math.min(MAX_NOTES_WIDTH, Math.max(MIN_NOTES_WIDTH, notes)),
      };
    }
  } catch {
    // Fall through to defaults.
  }
  return { sidebar: DEFAULT_SIDEBAR_WIDTH, notes: DEFAULT_NOTES_WIDTH };
}

function loadSavedTabs(): OpenTab[] {
  try {
    const raw = window.localStorage.getItem(OPEN_TABS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed
      .filter((tab): tab is OpenTab => {
        if (!tab || typeof tab !== "object") return false;
        const candidate = tab as Record<string, unknown>;
        return (
          typeof candidate.id === "string" &&
          typeof candidate.title === "string" &&
          typeof candidate.space_id === "string" &&
          typeof candidate.folder_id === "string"
        );
      })
      .filter((tab) => {
        if (seen.has(tab.id)) return false;
        seen.add(tab.id);
        return true;
      })
      .slice(0, 8);
  } catch {
    return [];
  }
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<{
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [graphPage, setGraphPage] = useState<{folder: Folder; record: GraphRecord} | null>(null);
  const openingGraph = useRef(false);
  const [viewMode, setViewMode] = useState<"workspace" | "spaces" | "daily">(() => {
    try {
      return localStorage.getItem(HOME_VIEW_KEY) === "workspace" ? "workspace" : "spaces";
    } catch {
      return "spaces";
    }
  });
  const [dailyDate, setDailyDate] = useState(todayKey());
  const [dailyTab, setDailyTab] = useState<DailyTab>("overview");
  const [dailyRefresh, setDailyRefresh] = useState(0);

  const [theme, setTheme] = useState<ThemeMode>("warm");
  const [editorMode, setEditorMode] = useState<EditorMode>("rich");
  const [focusMode, setFocusMode] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [tagBrowser, setTagBrowser] = useState<{ initialTag?: string } | null>(null);

  // Resizable workspace panes
  const [sidebarWidth, setSidebarWidth] = useState(
    () => loadPaneWidths().sidebar
  );
  const [notesWidth, setNotesWidth] = useState(
    () => loadPaneWidths().notes
  );
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  const [spaces, setSpaces] = useState<Space[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);

  // Editor tabs and back/forward navigation
  const [tabs, setTabs] = useState<OpenTab[]>(loadSavedTabs);
  const [editorReloadToken, setEditorReloadToken] = useState(0);
  const [navIndex, setNavIndex] = useState(-1);
  const [navLength, setNavLength] = useState(0);

  // Trash and version history panels
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<NoteRevisionSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Global caches for Command Palette, WikiLink autocomplete, & SpacesView
  const [allFolders, setAllFolders] = useState<Folder[]>([]);
  const [allNotes, setAllNotes] = useState<NoteSummary[]>([]);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"space" | "all">("space");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  // Right Reference Sidebar (Web Links & Internal [[Note Links]])
  const [referenceTarget, setReferenceTarget] =
    useState<ReferenceTarget | null>(null);

  // Modals
  const [stacks, setStacks] = useState<SpaceStack[]>([]);
  // Stacks change only together with their spaces, so they are read again whenever those change.
  useEffect(() => {
    listStacks().then(setStacks).catch(() => {});
  }, [spaces]);
  // The new space / edit space box. A null space means a new one.
  const [spaceDialog, setSpaceDialog] = useState<{ space: Space | null } | null>(null);
  const [promptState, setPromptState] = useState<PromptState>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [moveNoteTarget, setMoveNoteTarget] = useState<{
    id: string;
    title: string;
    folderId: string;
  } | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);

  const editorRef = useRef<NoteEditorHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const currentFolder = useRef(activeFolderId);
  currentFolder.current = activeFolderId;
  const listRevision = useRef(0);
  const cacheRevision = useRef(0);

  // Navigation history (note visits) and tab bookkeeping.
  const historyRef = useRef<{ noteId: string; title: string }[]>([]);
  const navIndexRef = useRef(-1);
  const lastActiveRef = useRef<{ noteId: string; title: string } | null>(null);
  const suppressHistoryNoteRef = useRef<string | null>(null);
  const tabIntentRef = useRef<"replace" | "new">("replace");
  const prevActiveNoteIdRef = useRef<string | null>(null);

  const showError = useCallback((msg: string) => {
    setErrorBanner(msg);
  }, []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (msg: string, ms = 2800) => {
      setStatusToast({ message: msg });
      clearToastTimer();
      toastTimerRef.current = window.setTimeout(() => {
        setStatusToast(null);
        toastTimerRef.current = null;
      }, ms);
    },
    [clearToastTimer]
  );

  const showActionToast = useCallback(
    (msg: string, actionLabel: string, onAction: () => void, ms = 8000) => {
      setStatusToast({ message: msg, actionLabel, onAction });
      clearToastTimer();
      toastTimerRef.current = window.setTimeout(() => {
        setStatusToast(null);
        toastTimerRef.current = null;
      }, ms);
    },
    [clearToastTimer]
  );

  // Fire plan-block reminders while the app is open.
  useEffect(
    () =>
      startReminderScheduler((title, body) => showToast(`${title} · ${body}`, 9000)),
    [showToast]
  );

  // Check GitHub Releases (never ordinary commits) for new published versions.
  useEffect(() => startReleaseUpdateWatcher(), []);

  // Apply theme to <html data-theme="...">
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    applyGlassWindow(theme === "glass");
    applyGlassSolid();
  }, [theme]);

  // Track the window width so panes never squeeze the editor out of view.
  useEffect(() => {
    const handleWindowResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  // Remember the user's pane widths between launches.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        PANE_WIDTHS_KEY,
        JSON.stringify({ sidebar: sidebarWidth, notes: notesWidth })
      );
    } catch {
      // Non-fatal
    }
  }, [sidebarWidth, notesWidth]);

  const refreshGlobalCaches = useCallback(async () => {
    const revision = ++cacheRevision.current;
    try {
      const [loadedFolders, loadedNotes] = await Promise.all([
        listAllFolders(),
        listAllNotes(),
      ]);
      if (revision !== cacheRevision.current) return;
      setAllFolders(loadedFolders);
      setAllNotes(loadedNotes);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    if (loading || viewMode === "daily") return;
    try {
      localStorage.setItem(HOME_VIEW_KEY, viewMode);
    } catch {
      // Navigation remains available when preferences cannot be stored.
    }
  }, [viewMode, loading]);

  const persistState = useCallback(
    (
      spaceId: string | null,
      folderId: string | null,
      noteId: string | null,
      nextTheme: ThemeMode,
      nextEditorMode: EditorMode
    ) => {
      if (!hydratedRef.current) return;
      void setAppState({
        active_space_id: spaceId,
        active_folder_id: folderId,
        active_note_id: noteId,
        theme: nextTheme,
        editor_mode: nextEditorMode,
      }).catch(() => {
        // Non-fatal
      });
    },
    []
  );

  // Load folder + notes + active note helper
  const loadFolderContents = useCallback(
    async (folderId: string | null, preferredNoteId?: string | null) => {
      if (!folderId) {
        setNotes([]);
        setActiveNoteId(null);
        setActiveNote(null);
        return null;
      }
      const folderNotes = await listNotes(folderId);
      setNotes(folderNotes);

      const nextNoteId =
        preferredNoteId && folderNotes.some((n) => n.id === preferredNoteId)
          ? preferredNoteId
          : folderNotes[0]?.id ?? null;

      setActiveNoteId(nextNoteId);
      if (nextNoteId) {
        const fullNote = await getNote(nextNoteId);
        setActiveNote(fullNote);
      } else {
        setActiveNote(null);
      }
      return nextNoteId;
    },
    []
  );

  const loadSpaceContents = useCallback(
    async (
      spaceId: string | null,
      preferredFolderId?: string | null,
      preferredNoteId?: string | null
    ) => {
      if (!spaceId) {
        setFolders([]);
        setActiveFolderId(null);
        setNotes([]);
        setActiveNoteId(null);
        setActiveNote(null);
        return { folderId: null, noteId: null };
      }

      const spaceFolders = await listFolders(spaceId);
      setFolders(spaceFolders);

      const nextFolderId =
        preferredFolderId &&
        spaceFolders.some((f) => f.id === preferredFolderId)
          ? preferredFolderId
          : spaceFolders[0]?.id ?? null;

      setActiveFolderId(nextFolderId);
      const nextNoteId = await loadFolderContents(nextFolderId, preferredNoteId);
      return { folderId: nextFolderId, noteId: nextNoteId };
    },
    [loadFolderContents]
  );

  const bootstrapAll = useCallback(async () => {
    const [loadedSpaces, savedState, loadedAllFolders, loadedAllNotes] =
      await Promise.all([
        listSpaces(),
        getAppState(),
        listAllFolders(),
        listAllNotes(),
      ]);

    setSpaces(loadedSpaces);
    setAllFolders(loadedAllFolders);
    setAllNotes(loadedAllNotes);
    setTheme(savedState.theme || "warm");
    setEditorMode(savedState.editor_mode || "rich");

    const initialSpaceId =
      savedState.active_space_id &&
      loadedSpaces.some((s) => s.id === savedState.active_space_id)
        ? savedState.active_space_id
        : loadedSpaces[0]?.id ?? null;

    if (loadedSpaces.length === 0) {
      setTabs([]);
      setViewMode("spaces");
    }

    setActiveSpaceId(initialSpaceId);
    await loadSpaceContents(
      initialSpaceId,
      savedState.active_folder_id,
      savedState.active_note_id
    );
  }, [loadSpaceContents]);

  // Initial bootstrap
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await bootstrapAll();
        if (!cancelled) {
          hydratedRef.current = true;
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          showError(
            err instanceof Error
              ? err.message
              : "Failed to initialize Margin Ant"
          );
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bootstrapAll, showError]);

  // Persist active state whenever it changes after hydration
  useEffect(() => {
    persistState(activeSpaceId, activeFolderId, activeNoteId, theme, editorMode);
  }, [activeSpaceId, activeFolderId, activeNoteId, theme, editorMode, persistState]);

  // Keep the active note represented in the tab strip. Normal navigation replaces
  // the current tab; Ctrl/Cmd+click or middle-click opens an additional tab.
  useEffect(() => {
    if (!activeNote) return;
    const nextTab: OpenTab = {
      id: activeNote.id,
      title: activeNote.title,
      space_id: activeNote.space_id,
      folder_id: activeNote.folder_id,
    };
    const intent = tabIntentRef.current;
    tabIntentRef.current = "replace";

    setTabs((prev) => {
      const existing = prev.findIndex((tab) => tab.id === activeNote.id);
      if (existing >= 0) {
        const next = [...prev];
        next[existing] = nextTab;
        return next;
      }
      if (intent === "new") {
        return [...prev, nextTab].slice(-8);
      }
      const previous = prev.findIndex(
        (tab) => tab.id === prevActiveNoteIdRef.current
      );
      if (previous >= 0) {
        const next = [...prev];
        next[previous] = nextTab;
        return next;
      }
      return [...prev, nextTab].slice(-8);
    });
    prevActiveNoteIdRef.current = activeNote.id;
  }, [activeNote]);

  // Drop restored tabs for notes that no longer exist.
  useEffect(() => {
    if (loading) return;
    setTabs((prev) => {
      const valid = prev.filter((tab) =>
        allNotes.some((note) => note.id === tab.id)
      );
      return valid.length === prev.length ? prev : valid;
    });
  }, [loading, allNotes]);

  // Persist the tab strip between launches.
  useEffect(() => {
    if (loading) return;
    try {
      window.localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(tabs));
    } catch {
      // Non-fatal
    }
  }, [tabs, loading]);

  // Record note visits for Back/Forward without counting saves of the same note.
  useEffect(() => {
    if (!activeNote) return;
    const entry = { noteId: activeNote.id, title: activeNote.title };
    const last = lastActiveRef.current;

    if (suppressHistoryNoteRef.current === entry.noteId) {
      suppressHistoryNoteRef.current = null;
    } else if (!last || last.noteId !== entry.noteId) {
      const next = historyRef.current.slice(0, navIndexRef.current + 1);
      next.push(entry);
      if (next.length > 50) next.shift();
      historyRef.current = next;
      navIndexRef.current = next.length - 1;
      setNavIndex(navIndexRef.current);
      setNavLength(next.length);
    }
    lastActiveRef.current = entry;
  }, [activeNote]);

  // Live search effect
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchNotes(
          trimmed,
          searchScope === "space" ? activeSpaceId : null
        );
        if (!cancelled) {
          setSearchResults(results);
          setIsSearching(false);
        }
      } catch (err) {
        if (!cancelled) {
          setIsSearching(false);
          showError(err instanceof Error ? err.message : "Search failed");
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, searchScope, activeSpaceId, showError]);

  // Note creation
  const handleCreateNote = useCallback(async (folderId = activeFolderId) => {
    if (!folderId) return;
    try {
      await editorRef.current?.flushSave();
      setViewMode("workspace");
      const created = await createNote(folderId);
      const [updatedNotes, updatedFolders] = await Promise.all([
        listNotes(folderId),
        activeSpaceId ? listFolders(activeSpaceId) : Promise.resolve([]),
      ]);
      setActiveFolderId(folderId);
      setNotes(updatedNotes);
      if (activeSpaceId) setFolders(updatedFolders);
      setActiveNoteId(created.id);
      setActiveNote(created);
      setSearchQuery("");
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create note");
    }
  }, [activeFolderId, activeSpaceId, showError, refreshGlobalCaches]);

  async function openFolderGraph(folder: Folder, id?: string) {
    if (openingGraph.current) return;
    openingGraph.current = true;
    try {
      await editorRef.current?.flushSave();
      const record = id ? await getGraph(id) : await createGraph(folder.id);
      if (record.folderId !== folder.id) throw new Error("The graph no longer belongs to this folder.");
      if (!id) {
        setSearchQuery("");
        setSearchScope("space");
        if (folder.id !== activeFolderId) {
          setActiveFolderId(folder.id);
          await loadFolderContents(folder.id);
        }
      }
      setGraphPage({folder, record});
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    } finally {
      openingGraph.current = false;
    }
  }

  function openListedGraph(graph: GraphSummary) {
    const folder = [...folders, ...allFolders].find(f => f.id === graph.folderId);
    if (folder) void openFolderGraph(folder, graph.id);
    else showError("This folder is no longer available.");
  }
  // Global keyboard shortcuts: Ctrl+P, Ctrl+K (outside editor), Ctrl+\, Ctrl+Shift+M, Ctrl+F, Ctrl+N
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (graphPage || tagBrowser || document.querySelector(".diary-room") || document.querySelector('[data-library-room="reading"]')) return;
      const key = e.key.toLowerCase();

      if (key === "p") {
        e.preventDefault();
        void refreshGlobalCaches();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      if (key === "k" && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        const inEditor = Boolean(target?.closest(".ProseMirror"));
        if (!inEditor) {
          e.preventDefault();
          void refreshGlobalCaches();
          setCommandPaletteOpen((v) => !v);
        }
        return;
      }

      if (e.key === "\\" && viewMode === "workspace") {
        e.preventDefault();
        setFocusMode((v) => !v);
        return;
      }

      if (e.shiftKey && key === "m" && viewMode === "workspace") {
        e.preventDefault();
        setEditorMode((curr) => {
          const idx = EDITOR_MODE_ORDER.indexOf(curr);
          return EDITOR_MODE_ORDER[(idx + 1) % EDITOR_MODE_ORDER.length];
        });
        return;
      }

      if (key === "f" && viewMode === "workspace") {
        e.preventDefault();
        if (focusMode) setFocusMode(false);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
      } else if (
        key === "n" &&
        (viewMode === "workspace" || viewMode === "spaces") &&
        !spaceDialog &&
        !promptState &&
        !confirmState &&
        !commandPaletteOpen
      ) {
        e.preventDefault();
        void handleCreateNote();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    handleCreateNote,
    refreshGlobalCaches,
    viewMode,
    focusMode,
    spaceDialog,
    promptState,
    confirmState,
    commandPaletteOpen,
    tagBrowser, graphPage,
  ]);

  // Open Spaces gallery
  const handleOpenSpacesView = async () => {
    await editorRef.current?.flushSave();
    await refreshGlobalCaches();
    setReferenceTarget(null);
    setFocusMode(false);
    // The notes shrink back into the square of the space they came from.
    await zoomBetween(
      document.querySelector<HTMLElement>(".app-shell"),
      () => flushSync(() => setViewMode("spaces")),
      () => document.querySelector<HTMLElement>(`[data-space-id="${activeSpaceId}"] .space-tile-art`),
    );
  };

  // Daily journal page (private, hidden from folders and search)
  const handleOpenDaily = async (date: string, tab: DailyTab) => {
    await editorRef.current?.flushSave();
    setReferenceTarget(null);
    setDailyDate(date);
    setDailyTab(tab);
    setViewMode("daily");
  };

  // Space handlers
  const handleSelectSpace = async (spaceId: string) => {
    try {
      await editorRef.current?.flushSave();
      setReferenceTarget(null);
      setViewMode("workspace");
      if (spaceId !== activeSpaceId) {
        setActiveSpaceId(spaceId);
        await loadSpaceContents(spaceId);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to switch Space");
    }
  };

  const handleSaveSpace = async (draft: SpaceDraft) => {
    await editorRef.current?.flushSave();
    const saved = await saveSpace(draft);
    if (draft.id) {
      setSpaces((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));
      showToast("Space saved");
      void refreshGlobalCaches();
      return;
    }
    // The space exists now, so a failure to open it must not make the box save it twice.
    try {
      setSpaces(await listSpaces());
      setActiveSpaceId(saved.id);
      await loadSpaceContents(saved.id);
      setViewMode("workspace");
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to open the new space");
    }
  };

  // The new order shows at once and is saved behind it.
  const handleReorderSpaces = (ids: string[]) => {
    const before = spaces;
    setSpaces(ids.flatMap((id) => before.find((s) => s.id === id) ?? []));
    reorderSpaces(ids).catch((err) => {
      setSpaces(before);
      showError(typeof err === "string" ? err : "The new order could not be saved.");
    });
  };

  // Stacking changes the order too, so the spaces are read again.
  const rearrangeSpaces = async (change: Promise<void>) => {
    try {
      await change;
      setSpaces(await listSpaces());
    } catch (err) {
      showError(typeof err === "string" ? err : "The spaces could not be rearranged.");
    }
  };

  const replaceSpace = (saved: Space) => setSpaces((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));

  const handleSetSpaceBig = (space: Space, big: boolean) => {
    setSpaceBig(space.id, big)
      .then(replaceSpace)
      .catch(() => showError("The size could not be saved."));
  };

  // A cover dropped or pasted onto a square is saved at once, with a way back.
  const handleQuickCover = async (space: Space, cover: ImportedMedia) => {
    const draft = { id: space.id, name: space.name };
    replaceSpace(await saveSpace({ ...draft, coverPath: cover.media_path, coverFrame: null, keepReplaced: true }));
    showActionToast(`New cover for ${space.name}`, "Undo", () => {
      saveSpace({ ...draft, coverPath: space.cover_path, coverFrame: space.cover_frame })
        .then(replaceSpace)
        .catch(() => showError("The earlier cover could not be put back."));
    });
  };

  const handleDeleteSpace = async (space: Space) => {
    setConfirmState(null);
    try {
      await editorRef.current?.flushSave();
      await deleteSpace(space.id);
      const updatedSpaces = await listSpaces();
      setSpaces(updatedSpaces);
      setTabs((prev) => prev.filter((tab) => tab.space_id !== space.id));
      if (updatedSpaces.length === 0) {
        setActiveSpaceId(null);
        await loadSpaceContents(null);
        setTabs([]);
        setReferenceTarget(null);
        setFocusMode(false);
        setViewMode("spaces");
      } else if (space.id === activeSpaceId) {
        const nextSpaceId = updatedSpaces[0]?.id ?? null;
        setActiveSpaceId(nextSpaceId);
        await loadSpaceContents(nextSpaceId);
      }
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete Space");
    }
  };

  // Folder handlers
  const handleSelectFolder = async (folderId: string) => {
    if (folderId === activeFolderId && !searchQuery.trim() && viewMode === "workspace") {
      return;
    }
    try {
      await editorRef.current?.flushSave();
      setViewMode("workspace");
      setActiveFolderId(folderId);
      setSearchQuery("");
      await loadFolderContents(folderId);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to open Folder");
    }
  };

  const handleCreateFolder = async (name: string) => {
    setPromptState(null);
    if (!activeSpaceId) return;
    try {
      await editorRef.current?.flushSave();
      const created = await createFolder(activeSpaceId, name);
      const updatedFolders = await listFolders(activeSpaceId);
      setFolders(updatedFolders);
      setActiveFolderId(created.id);
      setSearchQuery("");
      await loadFolderContents(created.id);
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create Folder");
    }
  };

  const handleRenameFolder = async (folder: Folder, newName: string) => {
    setPromptState(null);
    try {
      const updated = await renameFolder(folder.id, newName);
      setFolders((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to rename Folder");
    }
  };

  const handleMoveFolder = async (folder: Folder, targetSpaceId: string) => {
    setMoveFolderTarget(null);
    try {
      await editorRef.current?.flushSave();
      await moveFolder(folder.id, targetSpaceId);
      if (activeSpaceId) {
        const remaining = await listFolders(activeSpaceId);
        setFolders(remaining);
        if (folder.id === activeFolderId) {
          const nextFolderId = remaining[0]?.id ?? null;
          setActiveFolderId(nextFolderId);
          await loadFolderContents(nextFolderId);
        }
      }
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to move Folder");
    }
  };

  const handleDeleteFolder = async (folder: Folder) => {
    setConfirmState(null);
    try {
      await editorRef.current?.flushSave();
      await deleteFolder(folder.id);
      if (activeSpaceId) {
        const updatedFolders = await listFolders(activeSpaceId);
        setFolders(updatedFolders);
        if (folder.id === activeFolderId) {
          const nextFolderId = updatedFolders[0]?.id ?? null;
          setActiveFolderId(nextFolderId);
          await loadFolderContents(nextFolderId);
        }
      }
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete Folder");
    }
  };

  // Navigate directly to any note by ID (switches Space/Folder if needed)
  const openNoteByIdAsMain = useCallback(
    async (noteId: string, options?: { newTab?: boolean }) => {
      try {
        await editorRef.current?.flushSave();
        const fullNote = await getNote(noteId);
        setViewMode("workspace");
        if (fullNote.space_id !== activeSpaceId) {
          setActiveSpaceId(fullNote.space_id);
          const spaceFolders = await listFolders(fullNote.space_id);
          setFolders(spaceFolders);
        }
        if (
          fullNote.folder_id !== activeFolderId ||
          fullNote.space_id !== activeSpaceId
        ) {
          setActiveFolderId(fullNote.folder_id);
          const folderNotes = await listNotes(fullNote.folder_id);
          setNotes(folderNotes);
        }
        if (options?.newTab) tabIntentRef.current = "new";
        setActiveNoteId(fullNote.id);
        setActiveNote(fullNote);
      } catch (err) {
        suppressHistoryNoteRef.current = null;
        showError(err instanceof Error ? err.message : "Failed to open note");
      }
    },
    [activeSpaceId, activeFolderId, showError]
  );

  const handleOpenWikiNote = useCallback(
    (noteId: string, title: string, inSidebar: boolean) => {
      const match = resolveLinkedNote(allNotes, noteId, title);
      if (!match && !noteId) {
        showError(`There is no note called “${title}” yet.`);
        return;
      }
      const targetId = match?.id ?? noteId;
      if (!inSidebar) {
        void openNoteByIdAsMain(targetId);
        return;
      }
      setReferenceTarget({
        kind: "note-link",
        noteId: targetId,
        title: match?.title || title,
        spaceName: match?.space_name,
        folderName: match?.folder_name,
      });
    },
    [allNotes, openNoteByIdAsMain, showError]
  );

  // Note handlers
  const handleSelectNote = async (
    noteId: string,
    options?: { newTab?: boolean }
  ) => {
    if (noteId === activeNoteId) return;
    try {
      await editorRef.current?.flushSave();
      const fullNote = await getNote(noteId);
      if (options?.newTab) tabIntentRef.current = "new";
      setActiveNoteId(fullNote.id);
      setActiveNote(fullNote);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to open note");
    }
  };

  const handleSelectSearchResult = async (
    result: SearchResult,
    options?: { newTab?: boolean }
  ) => {
    await openNoteByIdAsMain(result.note_id, options);
  };

  const handleSaveNote = useCallback(
    async (noteId: string, payload: UpdateNotePayload) => {
      const updated = await updateNote(noteId, payload);
      setActiveNote((prev) => (prev && prev.id === updated.id ? updated : prev));
      if (currentFolder.current === updated.folder_id) {
        const revision = ++listRevision.current;
        const folderNotes = await listNotes(updated.folder_id);
        if (currentFolder.current === updated.folder_id && revision === listRevision.current) {
          setNotes(folderNotes);
        }
      }
      void refreshGlobalCaches();
    },
    [refreshGlobalCaches]
  );

  const reorderNote = async (noteId: string, targetId: string, after: boolean) => {
    const folderId = activeFolderId;
    if (!folderId) return;
    try {
      await editorRef.current?.flushSave();
      const reordered = await moveNoteBefore(folderId, noteId, targetId, after);
      if (currentFolder.current === folderId) {
        ++listRevision.current;
        setNotes(reordered);
        const moved = reordered.find((item) => item.id === noteId);
        if (moved) setActiveNote((note) =>
          note?.id === noteId ? { ...note, is_pinned: moved.is_pinned } : note);
      }
      void refreshGlobalCaches();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showError(message);
      throw new Error(message);
    }
  };

  const openTags = async (initialTag?: string) => {
    try {
      await editorRef.current?.flushSave();
      await refreshGlobalCaches();
      setTagBrowser({ initialTag });
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not open tags");
    }
  };

  const handleTogglePinNote = async (noteSummary: NoteSummary) => {
    try {
      const nextPinned = !noteSummary.is_pinned;
      await togglePinNote(noteSummary.id, nextPinned);
      if (activeFolderId) {
        const refreshed = await listNotes(activeFolderId);
        setNotes(refreshed);
      }
      if (activeNote && activeNote.id === noteSummary.id) {
        setActiveNote({ ...activeNote, is_pinned: nextPinned });
      }
      showToast(nextPinned ? "Note pinned" : "Note unpinned");
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update pin");
    }
  };

  const handleRenameNote = async (noteSummary: NoteSummary, newTitle: string) => {
    setPromptState(null);
    try {
      if (noteSummary.id === activeNoteId) {
        await editorRef.current?.flushSave();
      }
      const full = await getNote(noteSummary.id);
      const updated = await updateNote(full.id, {
        title: newTitle,
        content_json: full.content_json,
        content_html: full.content_html,
        content_text: full.content_text,
        content_md: full.content_md,
        annotations_json: full.annotations_json,
        tags_json: full.tags_json,
      });
      if (activeNoteId === updated.id) {
        setActiveNote(updated);
      }
      if (activeFolderId) {
        const refreshedNotes = await listNotes(activeFolderId);
        setNotes(refreshedNotes);
      }
      void refreshGlobalCaches();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to rename note");
    }
  };

  const openMoveNoteModal = async (note: {
    id: string;
    title: string;
    folderId: string;
  }) => {
    try {
      const loadedAll = await listAllFolders();
      setAllFolders(loadedAll);
      setMoveNoteTarget(note);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load folders");
    }
  };

  const handleMoveNote = async (targetFolderId: string) => {
    if (!moveNoteTarget) return;
    const moving = moveNoteTarget;
    const fromFolderId = moving.folderId;
    const wasActive = moving.id === activeNoteId;
    setMoveNoteTarget(null);
    try {
      if (wasActive) {
        await editorRef.current?.flushSave();
      }
      await moveNote(moving.id, targetFolderId);
      if (activeSpaceId) {
        const updatedFolders = await listFolders(activeSpaceId);
        setFolders(updatedFolders);
      }
      if (activeFolderId) {
        const preferredId = wasActive ? null : activeNoteId;
        await loadFolderContents(activeFolderId, preferredId);
      }
      void refreshGlobalCaches();

      showActionToast("Note moved", "Undo", () => {
        void (async () => {
          try {
            await moveNote(moving.id, fromFolderId);
            await refreshNoteSurfaces();
            if (wasActive) {
              await openNoteByIdAsMain(moving.id);
            }
            showToast("Move undone");
          } catch (err) {
            showError(
              err instanceof Error ? err.message : "Failed to undo move"
            );
          }
        })();
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to move note");
    }
  };

  const refreshNoteSurfaces = useCallback(async () => {
    try {
      if (activeSpaceId) {
        setFolders(await listFolders(activeSpaceId));
      }
      if (activeFolderId) {
        setNotes(await listNotes(activeFolderId));
      }
    } catch {
      // Non-fatal
    }
    void refreshGlobalCaches();
  }, [activeFolderId, activeSpaceId, refreshGlobalCaches]);

  const handleDeleteNote = async (noteId: string) => {
    setConfirmState(null);
    const deletedTitle =
      notes.find((note) => note.id === noteId)?.title ||
      (activeNote?.id === noteId ? activeNote.title : "");
    try {
      await deleteNote(noteId);
      setTabs((prev) => prev.filter((tab) => tab.id !== noteId));
      if (activeSpaceId) {
        const updatedFolders = await listFolders(activeSpaceId);
        setFolders(updatedFolders);
      }
      if (activeFolderId) {
        const preferredId = noteId === activeNoteId ? null : activeNoteId;
        await loadFolderContents(activeFolderId, preferredId);
      }
      void refreshGlobalCaches();

      showActionToast(
        `"${deletedTitle || "Untitled Note"}" moved to Trash`,
        "Undo",
        () => {
          void (async () => {
            try {
              await restoreNote(noteId);
              await refreshNoteSurfaces();
              showToast("Note restored");
            } catch (err) {
              showError(
                err instanceof Error ? err.message : "Failed to restore note"
              );
            }
          })();
        }
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete note");
    }
  };

  // Export & Vault handlers
  const handleExportActiveNoteMarkdown = async () => {
    if (!activeNote) return;
    try {
      await editorRef.current?.flushSave();
      const savedPath = await exportNoteMarkdown(
        activeNote.id,
        activeNote.title || "note"
      );
      if (savedPath) showToast("Exported Markdown (.md)");
    } catch (err) {
      showError(
        err instanceof Error ? err.message : "Failed to export note as Markdown"
      );
    }
  };

  const handleExportSpaceZip = async (space: Space) => {
    try {
      await editorRef.current?.flushSave();
      const savedPath = await exportSpaceZip(space.id, space.name);
      if (savedPath) showToast("Space exported (.zip)");
    } catch (err) {
      showError(
        err instanceof Error ? err.message : "Failed to export Space archive"
      );
    }
  };

  const handleBackupVault = async () => {
    try {
      await editorRef.current?.flushSave();
      const savedPath = await backupVaultZip();
      if (savedPath) showToast("Vault backup saved (.zip)");
    } catch (err) {
      showError(
        err instanceof Error ? err.message : "Failed to create vault backup"
      );
    }
  };

  const handleConfirmRestoreVault = async () => {
    setConfirmState(null);
    try {
      const restored = await restoreVaultZip();
      if (restored) {
        setReferenceTarget(null);
        await bootstrapAll();
        setViewMode("workspace");
        showToast("Vault restored");
      }
    } catch (err) {
      showError(
        err instanceof Error ? err.message : "Failed to restore vault backup"
      );
    }
  };

  const handleOpenVaultFolder = async () => {
    try {
      await openVaultFolder();
      showToast("Opened Markdown vault folder");
    } catch (err) {
      showError(
        err instanceof Error ? err.message : "Failed to open vault folder"
      );
    }
  };

  // --- Trash ---

  const openTrash = useCallback(async () => {
    setTrashOpen(true);
    setTrashLoading(true);
    try {
      setTrashItems(await listTrash());
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load Trash");
    } finally {
      setTrashLoading(false);
    }
  }, [showError]);

  const handleRestoreTrashed = async (item: TrashItem) => {
    try {
      await restoreNote(item.id);
      setTrashItems((prev) => prev.filter((entry) => entry.id !== item.id));
      await refreshNoteSurfaces();
      showToast("Note restored");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to restore note");
    }
  };

  const handlePurgeTrashed = async (item: TrashItem) => {
    try {
      await purgeNote(item.id);
      setTrashItems((prev) => prev.filter((entry) => entry.id !== item.id));
      showToast("Note deleted forever");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete note");
    }
  };

  const handleEmptyTrash = async () => {
    try {
      const count = await emptyTrash();
      setTrashItems([]);
      showToast(count === 0 ? "Trash was already empty" : "Trash emptied");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to empty Trash");
    }
  };

  // --- Version history ---

  const openNoteHistory = useCallback(async () => {
    if (!activeNote) return;
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      await editorRef.current?.flushSave();
      setHistoryItems(await listNoteRevisions(activeNote.id));
    } catch (err) {
      setHistoryItems([]);
      showError(
        err instanceof Error ? err.message : "Failed to load version history"
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [activeNote, showError]);

  const handleRestoreRevision = async (revision: NoteRevisionSummary) => {
    if (!activeNote) return;
    try {
      await editorRef.current?.flushSave();
      const updated = await restoreNoteRevision(activeNote.id, revision.id);
      setActiveNote(updated);
      // The editor only rehydrates when the note id changes, so remount it once.
      setEditorReloadToken((token) => token + 1);
      if (activeFolderId) {
        setNotes(await listNotes(activeFolderId));
      }
      void refreshGlobalCaches();
      setHistoryOpen(false);
      showToast("Version restored — the replaced version is in History");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to restore version");
    }
  };

  // --- Tabs and back/forward ---

  const goBack = useCallback(() => {
    if (navIndexRef.current <= 0) return;
    const target = historyRef.current[navIndexRef.current - 1];
    if (!target) return;
    navIndexRef.current -= 1;
    setNavIndex(navIndexRef.current);
    suppressHistoryNoteRef.current = target.noteId;
    void openNoteByIdAsMain(target.noteId);
  }, [openNoteByIdAsMain]);

  const goForward = useCallback(() => {
    if (navIndexRef.current >= historyRef.current.length - 1) return;
    const target = historyRef.current[navIndexRef.current + 1];
    if (!target) return;
    navIndexRef.current += 1;
    setNavIndex(navIndexRef.current);
    suppressHistoryNoteRef.current = target.noteId;
    void openNoteByIdAsMain(target.noteId);
  }, [openNoteByIdAsMain]);

  const activateTab = useCallback(
    (tab: OpenTab) => {
      if (tab.id === activeNoteId) return;
      void openNoteByIdAsMain(tab.id);
    },
    [activeNoteId, openNoteByIdAsMain]
  );

  const closeTab = useCallback(
    async (tab: OpenTab) => {
      if (tab.id !== activeNoteId) {
        setTabs((prev) => prev.filter((entry) => entry.id !== tab.id));
        return;
      }
      await editorRef.current?.flushSave();
      const index = tabs.findIndex((entry) => entry.id === tab.id);
      const fallback = tabs[index + 1] ?? tabs[index - 1] ?? null;
      setTabs((prev) => prev.filter((entry) => entry.id !== tab.id));
      if (fallback) {
        await openNoteByIdAsMain(fallback.id);
      } else {
        setActiveNoteId(null);
        setActiveNote(null);
        setReferenceTarget(null);
      }
    },
    [activeNoteId, tabs, openNoteByIdAsMain]
  );

  useEffect(() => {
    const handleNavigationKeys = (e: KeyboardEvent) => {
      if (graphPage || document.querySelector(".diary-room")) return;
      if (
        commandPaletteOpen ||
        confirmState !== null ||
        promptState !== null ||
        trashOpen ||
        historyOpen
      ) {
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          goBack();
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          goForward();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Tab" && tabs.length > 1) {
        e.preventDefault();
        const index = tabs.findIndex((tab) => tab.id === activeNoteId);
        const nextIndex = e.shiftKey
          ? (index - 1 + tabs.length) % tabs.length
          : (index + 1) % tabs.length;
        activateTab(tabs[nextIndex]);
      }
    };
    window.addEventListener("keydown", handleNavigationKeys);
    return () => window.removeEventListener("keydown", handleNavigationKeys);
  }, [
    graphPage,
    goBack,
    goForward,
    tabs,
    activeNoteId,
    activateTab,
    commandPaletteOpen,
    confirmState,
    promptState,
    trashOpen,
    historyOpen,
  ]);

  const activeSpace = spaces.find((s) => s.id === activeSpaceId) ?? null;
  const activeFolder = folders.find((f) => f.id === activeFolderId) ?? null;

  // Clamp stored widths so the editor always keeps a usable minimum width.
  const spaceForPanels = Math.max(
    MIN_SIDEBAR_WIDTH + MIN_NOTES_WIDTH,
    viewportWidth - PANE_RESIZER_WIDTH * 2 - MIN_EDITOR_WIDTH
  );
  const clampedSidebarWidth = Math.min(
    sidebarWidth,
    MAX_SIDEBAR_WIDTH,
    Math.max(MIN_SIDEBAR_WIDTH, spaceForPanels - MIN_NOTES_WIDTH)
  );
  const clampedNotesWidth = Math.min(
    notesWidth,
    MAX_NOTES_WIDTH,
    Math.max(MIN_NOTES_WIDTH, spaceForPanels - clampedSidebarWidth)
  );
  const maxSidebarWidth = Math.min(
    MAX_SIDEBAR_WIDTH,
    Math.max(MIN_SIDEBAR_WIDTH, spaceForPanels - MIN_NOTES_WIDTH)
  );
  const maxNotesWidth = Math.min(
    MAX_NOTES_WIDTH,
    Math.max(MIN_NOTES_WIDTH, spaceForPanels - clampedSidebarWidth)
  );

  if (loading) {
    return <div className="app-loading">Loading Margin Ant…</div>;
  }

  return (
    <>
      {graphPage ? (
        <GraphEditor key={graphPage.record.id} initial={graphPage.record} folderName={graphPage.folder.name}
          returnLabel="Back to notes" onBack={() => setGraphPage(null)}
          onReplace={record => setGraphPage({...graphPage, record})} />
      ) : viewMode === "spaces" ? (
        <SpacesView
          spaces={spaces}
          allFolders={allFolders}
          activeSpaceId={activeSpaceId}
          theme={theme}
          onSetTheme={setTheme}
          stacks={stacks}
          onOpenSpace={handleSelectSpace}
          onStackSpaces={(onto, moving) => void rearrangeSpaces(stackSpaces(onto, moving))}
          onUnstackSpace={(id) => void rearrangeSpaces(unstackSpace(id))}
          onDissolveStack={(id) => void rearrangeSpaces(dissolveStack(id))}
          onRenameStack={(id, name) => void rearrangeSpaces(renameStack(id, name))}
          onSetSpaceBig={handleSetSpaceBig}
          onQuickCover={handleQuickCover}
          onError={showError}
          onBackToNotes={() => setViewMode("workspace")}
          onOpenCreateSpace={() => setSpaceDialog({ space: null })}
          onEditSpace={(space) => setSpaceDialog({ space })}
          onReorderSpaces={handleReorderSpaces}
          onExportSpaceZip={(space) => void handleExportSpaceZip(space)}
          onRequestDeleteSpace={(space) =>
            setConfirmState({ kind: "delete-space", space })
          }
          onOpenVaultFolder={() => void handleOpenVaultFolder()}
          onBackupVault={() => void handleBackupVault()}
          onRestoreVault={() => setConfirmState({ kind: "restore-vault" })}
        />
      ) : (
        <div
          className={`app-shell${viewMode === "daily" ? " is-daily-studio" : focusMode ? " is-focus-mode" : ""}`}
          style={
            focusMode || viewMode === "daily"
              ? undefined
              : {
                  gridTemplateColumns: `${clampedSidebarWidth}px ${PANE_RESIZER_WIDTH}px ${clampedNotesWidth}px ${PANE_RESIZER_WIDTH}px minmax(0, 1fr)`,
                }
          }
        >
          {!focusMode && viewMode !== "daily" ? (
            <SpaceSidebar
              spaces={spaces}
              activeSpace={activeSpace}
              folders={folders}
              activeFolderId={activeFolderId}
              dailySelectedDate={null}
              dailyRefreshKey={dailyRefresh}
              onSelectDay={(date) => void handleOpenDaily(date, "write")}
              onOpenDaily={() => void handleOpenDaily(todayKey(), "overview")}
              onSelectSpace={(id) => void handleSelectSpace(id)}
              onOpenSpacesView={() => void handleOpenSpacesView()}
              onOpenCreateSpace={() => setSpaceDialog({ space: null })}
              onSelectFolder={(id) => void handleSelectFolder(id)}
              onOpenCreateFolder={() => setPromptState({ kind: "create-folder" })}
              onOpenRenameFolder={(folder) =>
                setPromptState({ kind: "rename-folder", folder })
              }
              onOpenMoveFolder={(folder) => setMoveFolderTarget(folder)}
              onRequestDeleteFolder={(folder) =>
                setConfirmState({ kind: "delete-folder", folder })
              }
              onOpenTrash={() => void openTrash()}
            />
          ) : null}

          {!focusMode && viewMode !== "daily" ? (
            <PaneResizer
              label="Resize Spaces sidebar"
              value={clampedSidebarWidth}
              min={MIN_SIDEBAR_WIDTH}
              max={maxSidebarWidth}
              defaultValue={DEFAULT_SIDEBAR_WIDTH}
              onChange={setSidebarWidth}
            />
          ) : null}

          {viewMode === "daily" ? (
            <DailyPage
              date={dailyDate}
              tab={dailyTab}
              onSelectDate={setDailyDate}
              onSelectTab={setDailyTab}
              refreshKey={dailyRefresh}
              onBack={() => {
                setFocusMode(false);
                setViewMode("workspace");
              }}
              onChanged={() => setDailyRefresh((n) => n + 1)}
            />
          ) : (
            <>
          {!focusMode ? (
            <NotesListPane
              graphFolders={allFolders} graphSpaces={spaces} activeSpaceId={activeSpaceId}
              onOpenGraph={openListedGraph}
              onCreateGraph={() => {if(activeFolder) void openFolderGraph(activeFolder);}}
              onMoveWithinFolder={reorderNote}
              onOpenTags={(tag) => void openTags(tag)}
              activeFolder={activeFolder}
              notes={notes}
              activeNoteId={activeNoteId}
              searchQuery={searchQuery}
              searchScope={searchScope}
              searchResults={searchResults}
              allNotes={allNotes}
              isSearching={isSearching}
              searchInputRef={searchInputRef}
              onSearchQueryChange={setSearchQuery}
              onSearchScopeChange={setSearchScope}
              onSelectNote={(id, options) =>
                void handleSelectNote(id, options)
              }
              onSelectSearchResult={(result, options) =>
                void handleSelectSearchResult(result, options)
              }
              onCreateNote={() => void handleCreateNote()}
              onTogglePinNote={(n) => void handleTogglePinNote(n)}
              onOpenRenameNote={(note) =>
                setPromptState({ kind: "rename-note", note })
              }
              onOpenMoveNote={(note) =>
                void openMoveNoteModal({
                  id: note.id,
                  title: note.title,
                  folderId: note.folder_id,
                })
              }
              onRequestDeleteNote={(note) =>
                setConfirmState({
                  kind: "delete-note",
                  note: { id: note.id, title: note.title },
                })
              }
            />
          ) : null}

          {!focusMode ? (
            <PaneResizer
              label="Resize notes list"
              value={clampedNotesWidth}
              min={MIN_NOTES_WIDTH}
              max={maxNotesWidth}
              defaultValue={DEFAULT_NOTES_WIDTH}
              onChange={setNotesWidth}
            />
          ) : null}

          <div className="editor-workspace-area">
            <div className="editor-stack">
              <NoteTabsBar
                tabs={tabs}
                activeNoteId={activeNoteId}
                canGoBack={navIndex > 0}
                canGoForward={navIndex >= 0 && navIndex < navLength - 1}
                onBack={goBack}
                onForward={goForward}
                onSelectTab={activateTab}
                onCloseTab={(tab) => void closeTab(tab)}
              />
              <NoteEditor
                key={`editor-${editorReloadToken}`}
                ref={editorRef}
                note={activeNote}
                spaceName={activeSpace?.name ?? ""}
                folderName={activeFolder?.name ?? ""}
                allNotes={allNotes}
                editorMode={editorMode}
                focusMode={focusMode}
                canCreateNote={Boolean(activeFolder)}
                onSetEditorMode={setEditorMode}
                onToggleFocusMode={() => setFocusMode((v) => !v)}
                onSaveNote={handleSaveNote}
                onCreateNote={() => void handleCreateNote()}
                onMoveNote={() => {
                  if (!activeNote) return;
                  void openMoveNoteModal({
                    id: activeNote.id,
                    title: activeNote.title,
                    folderId: activeNote.folder_id,
                  });
                }}
                onDeleteNote={() => {
                  if (!activeNote) return;
                  setConfirmState({
                    kind: "delete-note",
                    note: { id: activeNote.id, title: activeNote.title },
                  });
                }}
                onExportNoteMarkdown={() =>
                  void handleExportActiveNoteMarkdown()
                }
                onPrintNote={() => window.print()}
                onOpenLinkPreview={(url, title) =>
                  setReferenceTarget({ kind: "web-link", url, title })
                }
                onOpenWikiNote={handleOpenWikiNote}
                onOpenHistory={() => void openNoteHistory()}
                onError={showError}
              />
            </div>

            {referenceTarget ? (
              <LinkPreviewSidebar
                target={referenceTarget}
                onClose={() => setReferenceTarget(null)}
                onOpenNoteAsMain={(noteId) => {
                  setReferenceTarget(null);
                  void openNoteByIdAsMain(noteId);
                }}
                onError={showError}
              />
            ) : null}
          </div>
            </>
          )}
        </div>
      )}

      {/* Command Palette (Ctrl+P) */}
      {tagBrowser && <TagBrowser
        notes={searchScope === "all" ? allNotes : allNotes.filter((note) => note.space_id === activeSpaceId)}
        initialTag={tagBrowser.initialTag}
        onClose={() => setTagBrowser(null)}
        onOpenNote={(note) => {
          setTagBrowser(null);
          setSearchQuery("");
          setSearchScope("space");
          void openNoteByIdAsMain(note.id);
        }}
      />}

      <PaneCreateMenu onGraph={id => { const folder = folders.find(f => f.id === id); if (folder) void openFolderGraph(folder); }} activeFolderId={activeFolderId} folders={folders} canCreateFolder={!!activeSpaceId} onNote={id => void handleCreateNote(id)} onFolder={() => setPromptState({kind:"create-folder"})} />
      <CommandPalette
        open={commandPaletteOpen}
        notes={allNotes}
        folders={allFolders}
        spaces={spaces}
        hasActiveNote={Boolean(activeNote)}
        focusMode={focusMode}
        theme={theme}
        editorMode={editorMode}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectNote={(n) => void openNoteByIdAsMain(n.id)}
        onSelectFolder={(f) => {
          void (async () => {
            if (f.space_id !== activeSpaceId) {
              setActiveSpaceId(f.space_id);
              const sf = await listFolders(f.space_id);
              setFolders(sf);
            }
            await handleSelectFolder(f.id);
          })();
        }}
        onSelectSpace={(s) => void handleSelectSpace(s.id)}
        onCreateNote={() => void handleCreateNote()}
        onToggleFocusMode={() => setFocusMode((v) => !v)}
        onSetEditorMode={setEditorMode}
        onSetTheme={setTheme}
        onExportNoteMarkdown={() => void handleExportActiveNoteMarkdown()}
        onPrintNote={() => window.print()}
        onOpenSpacesGallery={() => void handleOpenSpacesView()}
        onBackupVault={() => void handleBackupVault()}
        onOpenVaultFolder={() => void handleOpenVaultFolder()}
      />

      {/* Modals */}
      {spaceDialog ? (
        <SpaceDialog space={spaceDialog.space} onSave={handleSaveSpace} onClose={() => setSpaceDialog(null)} />
      ) : null}

      <TextPromptModal
        open={promptState !== null}
        title={
          promptState?.kind === "create-folder"
              ? "New Folder"
              : promptState?.kind === "rename-folder"
                ? "Rename Folder"
                : promptState?.kind === "rename-note"
                  ? "Rename Note"
                  : ""
        }
        label={
          promptState?.kind === "create-folder" ||
          promptState?.kind === "rename-folder"
            ? "Folder Name"
            : "Note Title"
        }
        initialValue={
          promptState?.kind === "rename-folder"
              ? promptState.folder.name
              : promptState?.kind === "rename-note"
                ? promptState.note.title
                : ""
        }
        placeholder={
          promptState?.kind === "create-folder"
            ? "e.g. Meeting Notes, Ideas"
            : undefined
        }
        submitLabel={
          promptState?.kind === "create-folder" ? "Create Folder" : "Save"
        }
        onSubmit={(val) => {
          if (!promptState) return;
          if (promptState.kind === "create-folder") {
            void handleCreateFolder(val);
          } else if (promptState.kind === "rename-folder") {
            void handleRenameFolder(promptState.folder, val);
          } else if (promptState.kind === "rename-note") {
            void handleRenameNote(promptState.note, val);
          }
        }}
        onClose={() => setPromptState(null)}
        testId="text-prompt-modal"
      />

      <MoveNoteModal
        open={moveNoteTarget !== null}
        noteTitle={moveNoteTarget?.title ?? ""}
        currentFolderId={moveNoteTarget?.folderId ?? ""}
        spaces={spaces}
        allFolders={allFolders}
        onSelectFolder={(folderId) => void handleMoveNote(folderId)}
        onClose={() => setMoveNoteTarget(null)}
      />

      <MoveFolderModal
        open={moveFolderTarget !== null}
        folderName={moveFolderTarget?.name ?? ""}
        currentSpaceId={moveFolderTarget?.space_id ?? ""}
        spaces={spaces}
        onSelectSpace={(spaceId) => {
          if (moveFolderTarget) {
            void handleMoveFolder(moveFolderTarget, spaceId);
          }
        }}
        onClose={() => setMoveFolderTarget(null)}
      />

      <TrashModal
        open={trashOpen}
        items={trashItems}
        loading={trashLoading}
        onClose={() => setTrashOpen(false)}
        onRestore={(item) => void handleRestoreTrashed(item)}
        onPurge={(item) => void handlePurgeTrashed(item)}
        onEmpty={() => void handleEmptyTrash()}
      />

      <HistoryModal
        open={historyOpen}
        noteTitle={activeNote?.title ?? ""}
        items={historyItems}
        loading={historyLoading}
        onClose={() => setHistoryOpen(false)}
        onRestore={(revision) => void handleRestoreRevision(revision)}
      />

      <ConfirmDialog
        open={confirmState !== null}
        title={
          confirmState?.kind === "delete-space"
            ? "Delete Space"
            : confirmState?.kind === "delete-folder"
              ? "Delete Folder"
              : confirmState?.kind === "delete-note"
                ? "Delete Note"
                : confirmState?.kind === "restore-vault"
                  ? "Restore Vault Backup"
                  : ""
        }
        description={
          confirmState?.kind === "delete-space"
            ? `Delete "${confirmState.space.name}" and all of its folders, notes, and graphs? This cannot be undone.`
            : confirmState?.kind === "delete-folder"
              ? `Delete "${confirmState.folder.name}" and all notes and graphs inside it? This cannot be undone.`
              : confirmState?.kind === "delete-note"
                ? `Move "${confirmState.note.title || "Untitled Note"}" to Trash? You can restore it later.`
                : confirmState?.kind === "restore-vault"
                  ? "This backup will replace your current notes, graphs, books, reading progress, and annotations. Continue?"
                  : ""
        }
        confirmLabel={
          confirmState?.kind === "restore-vault"
            ? "Choose Backup…"
            : confirmState?.kind === "delete-note"
              ? "Move to Trash"
              : "Delete"
        }
        danger
        onConfirm={() => {
          if (!confirmState) return;
          if (confirmState.kind === "delete-space") {
            void handleDeleteSpace(confirmState.space);
          } else if (confirmState.kind === "delete-folder") {
            void handleDeleteFolder(confirmState.folder);
          } else if (confirmState.kind === "delete-note") {
            void handleDeleteNote(confirmState.note.id);
          } else if (confirmState.kind === "restore-vault") {
            void handleConfirmRestoreVault();
          }
        }}
        onCancel={() => setConfirmState(null)}
        testId="confirm-dialog"
      />

      {statusToast ? (
        <div
          className={`app-status-toast${statusToast.actionLabel ? " has-action" : ""}`}
          role="status"
          data-testid="status-toast"
        >
          <span>{statusToast.message}</span>
          {statusToast.actionLabel && statusToast.onAction ? (
            <button
              type="button"
              className="app-status-toast-action"
              onClick={() => {
                const action = statusToast.onAction;
                clearToastTimer();
                setStatusToast(null);
                action?.();
              }}
              data-testid="status-toast-action"
            >
              {statusToast.actionLabel}
            </button>
          ) : null}
        </div>
      ) : null}

      {errorBanner ? (
        <div className="app-error-banner" role="alert" data-testid="error-banner">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <UpdateBanner
        onBeforeRestart={async () => {
          await editorRef.current?.flushSave();
        }}
      />
    </>
  );
}
