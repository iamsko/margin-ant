import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Archive,
  Columns2,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Folder as FolderIcon,
  FolderOpen,
  Layers,
  LayoutGrid,
  Maximize2,
  Moon,
  Printer,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import type { EditorMode, Folder, NoteSummary, Space, ThemeMode } from "../types";

export interface CommandPaletteProps {
  open: boolean;
  notes: NoteSummary[];
  folders: Folder[];
  spaces: Space[];
  hasActiveNote: boolean;
  focusMode: boolean;
  theme: ThemeMode;
  editorMode: EditorMode;
  onClose: () => void;
  onSelectNote: (note: NoteSummary) => void;
  onSelectFolder: (folder: Folder) => void;
  onSelectSpace: (space: Space) => void;
  onCreateNote: () => void;
  onToggleFocusMode: () => void;
  onSetEditorMode: (mode: EditorMode) => void;
  onSetTheme: (theme: ThemeMode) => void;
  onExportNoteMarkdown: () => void;
  onPrintNote: () => void;
  onOpenSpacesGallery: () => void;
  onBackupVault: () => void;
  onOpenVaultFolder: () => void;
}

interface PaletteItem {
  id: string;
  group: "Actions" | "Notes" | "Folders" | "Spaces";
  title: string;
  subtitle?: string;
  keywords: string;
  icon: "action" | "note" | "folder" | "space" | "theme" | "mode" | "export" | "print" | "vault" | "focus" | "new";
  run: () => void;
}

function fuzzyMatch(query: string, target: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = target.toLowerCase();
  if (hay.includes(q)) return true;
  let qi = 0;
  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function CommandPalette({
  open,
  notes,
  folders,
  spaces,
  hasActiveNote,
  focusMode,
  theme,
  editorMode,
  onClose,
  onSelectNote,
  onSelectFolder,
  onSelectSpace,
  onCreateNote,
  onToggleFocusMode,
  onSetEditorMode,
  onSetTheme,
  onExportNoteMarkdown,
  onPrintNote,
  onOpenSpacesGallery,
  onBackupVault,
  onOpenVaultFolder,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const pressedBackdropRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      setActiveIndex(0);
      dialog.showModal();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isBackdropEvent = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };

  const spaceNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of spaces) map.set(s.id, s.name);
    return map;
  }, [spaces]);

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: "act-new-note",
        group: "Actions",
        title: "New Note",
        subtitle: "Ctrl+N",
        keywords: "new create note document",
        icon: "new",
        run: onCreateNote,
      },
      {
        id: "act-focus-mode",
        group: "Actions",
        title: focusMode ? "Exit Focus Mode" : "Enter Focus Mode",
        subtitle: "Ctrl+\\",
        keywords: "focus zen distraction free maximize hide sidebar",
        icon: "focus",
        run: onToggleFocusMode,
      },
      {
        id: "act-mode-rich",
        group: "Actions",
        title: "Editor Mode: Rich",
        subtitle: editorMode === "rich" ? "Active" : "Ctrl+Shift+M",
        keywords: "editor mode rich wysiwyg",
        icon: "mode",
        run: () => onSetEditorMode("rich"),
      },
      {
        id: "act-mode-md",
        group: "Actions",
        title: "Editor Mode: Markdown Source",
        subtitle: editorMode === "markdown" ? "Active" : "Ctrl+Shift+M",
        keywords: "editor mode markdown source raw md",
        icon: "mode",
        run: () => onSetEditorMode("markdown"),
      },
      {
        id: "act-mode-split",
        group: "Actions",
        title: "Editor Mode: Split View",
        subtitle: editorMode === "split" ? "Active" : "Ctrl+Shift+M",
        keywords: "editor mode split side by side preview markdown",
        icon: "mode",
        run: () => onSetEditorMode("split"),
      },
      {
        id: "act-theme-warm",
        group: "Actions",
        title: "Theme: Warm Paper",
        subtitle: theme === "warm" ? "Active" : undefined,
        keywords: "theme warm paper editorial",
        icon: "theme",
        run: () => onSetTheme("warm"),
      },
      {
        id: "act-theme-light",
        group: "Actions",
        title: "Theme: Crisp Light",
        subtitle: theme === "light" ? "Active" : undefined,
        keywords: "theme crisp light daylight white",
        icon: "theme",
        run: () => onSetTheme("light"),
      },
      {
        id: "act-theme-dark",
        group: "Actions",
        title: "Theme: Quiet Dark",
        subtitle: theme === "dark" ? "Active" : undefined,
        keywords: "theme quiet dark night obsidian",
        icon: "theme",
        run: () => onSetTheme("dark"),
      },
      {
        id: "act-theme-glass", group: "Actions", title: "Theme: Glass",
        subtitle: theme === "glass" ? "Active" : undefined,
        keywords: "transparent translucent frosted window", icon: "theme",
        run: () => onSetTheme("glass"),
      },
      {
        id: "act-spaces",
        group: "Actions",
        title: "Open Spaces Gallery",
        subtitle: "Manage covers & exports",
        keywords: "spaces gallery overview all spaces",
        icon: "space",
        run: onOpenSpacesGallery,
      },
      {
        id: "act-vault-folder",
        group: "Actions",
        title: "Open Markdown Vault Folder",
        subtitle: "Windows Explorer",
        keywords: "vault folder explorer disk markdown files",
        icon: "vault",
        run: onOpenVaultFolder,
      },
      {
        id: "act-backup-vault",
        group: "Actions",
        title: "Backup Vault (.zip)",
        subtitle: "Save full database, media & markdown",
        keywords: "backup export vault zip archive",
        icon: "export",
        run: onBackupVault,
      },
    ];

    if (hasActiveNote) {
      actions.splice(
        2,
        0,
        {
          id: "act-export-md",
          group: "Actions",
          title: "Export Note as Markdown (.md)",
          keywords: "export note markdown save md file",
          icon: "export",
          run: onExportNoteMarkdown,
        },
        {
          id: "act-print-pdf",
          group: "Actions",
          title: "Print / Save Note as PDF",
          keywords: "print pdf export document",
          icon: "print",
          run: onPrintNote,
        }
      );
    }

    const noteItems: PaletteItem[] = notes.map((n) => ({
      id: `note-${n.id}`,
      group: "Notes",
      title: n.title || "Untitled Note",
      subtitle: `${n.space_name} / ${n.folder_name}`,
      keywords: `${n.title} ${n.space_name} ${n.folder_name} ${(n.tags || []).join(" ")}`,
      icon: "note",
      run: () => onSelectNote(n),
    }));

    const folderItems: PaletteItem[] = folders.map((f) => ({
      id: `folder-${f.id}`,
      group: "Folders",
      title: f.name,
      subtitle: spaceNameMap.get(f.space_id) ?? "",
      keywords: `${f.name} ${spaceNameMap.get(f.space_id) ?? ""} folder`,
      icon: "folder",
      run: () => onSelectFolder(f),
    }));

    const spaceItems: PaletteItem[] = spaces.map((s) => ({
      id: `space-${s.id}`,
      group: "Spaces",
      title: s.name,
      subtitle: "Space",
      keywords: `${s.name} space`,
      icon: "space",
      run: () => onSelectSpace(s),
    }));

    const combined = [...noteItems, ...actions, ...folderItems, ...spaceItems];
    if (!query.trim()) {
      return [...actions.slice(0, 8), ...noteItems.slice(0, 8)];
    }
    return combined
      .filter((item) => fuzzyMatch(query, `${item.title} ${item.subtitle ?? ""} ${item.keywords}`))
      .slice(0, 24);
  }, [
    notes,
    folders,
    spaces,
    spaceNameMap,
    hasActiveNote,
    focusMode,
    theme,
    editorMode,
    query,
    onSelectNote,
    onSelectFolder,
    onSelectSpace,
    onCreateNote,
    onToggleFocusMode,
    onSetEditorMode,
    onSetTheme,
    onExportNoteMarkdown,
    onPrintNote,
    onOpenSpacesGallery,
    onBackupVault,
    onOpenVaultFolder,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const container = resultsRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(".cp-item.is-active");
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const renderIcon = (item: PaletteItem) => {
    switch (item.icon) {
      case "note":
        return <FileText size={14} />;
      case "folder":
        return <FolderIcon size={14} />;
      case "space":
        return item.id === "act-spaces" ? <LayoutGrid size={14} /> : <Layers size={14} />;
      case "new":
        return <FilePlus2 size={14} />;
      case "focus":
        return <Maximize2 size={14} />;
      case "mode":
        return item.id === "act-mode-split" ? <Columns2 size={14} /> : <FileCode2 size={14} />;
      case "theme":
        return item.id.includes("dark") ? <Moon size={14} /> : item.id.includes("light") ? <Sun size={14} /> : <Sparkles size={14} />;
      case "export":
        return item.id === "act-backup-vault" ? <Archive size={14} /> : <Download size={14} />;
      case "print":
        return <Printer size={14} />;
      case "vault":
        return <FolderOpen size={14} />;
      default:
        return <Sparkles size={14} />;
    }
  };

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="folio-dialog command-palette-dialog"
      aria-labelledby={titleId}
      data-testid="command-palette"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
      onMouseDown={(e) => {
        pressedBackdropRef.current = isBackdropEvent(e);
      }}
      onMouseUp={(e) => {
        if (pressedBackdropRef.current && isBackdropEvent(e)) {
          dialogRef.current?.close();
        }
        pressedBackdropRef.current = false;
      }}
    >
      <h1 id={titleId} className="visually-hidden">
        Command Palette
      </h1>

      <div className="cp-search-row">
        <Search size={15} className="cp-search-icon" />
        <input
          ref={inputRef}
          type="text"
          className="cp-search-input"
          placeholder="Search notes, folders, spaces, or actions…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((idx) => (items.length ? (idx + 1) % items.length : 0));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((idx) =>
                items.length ? (idx - 1 + items.length) % items.length : 0
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              executeItem(items[activeIndex]);
            }
          }}
          data-testid="command-palette-input"
        />
        <kbd className="cp-kbd">Esc</kbd>
      </div>

      <div
        ref={resultsRef}
        className="cp-results scroller"
        role="listbox"
        data-testid="command-palette-results"
      >
        {items.length === 0 ? (
          <div className="cp-empty">No matching notes or commands.</div>
        ) : (
          items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={`cp-item${idx === activeIndex ? " is-active" : ""}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => executeItem(item)}
              data-testid={`cp-item-${item.id}`}
            >
              <span className="cp-item-icon">{renderIcon(item)}</span>
              <span className="cp-item-title">{item.title}</span>
              <span className="cp-item-group">{item.group}</span>
              {item.subtitle ? (
                <span className="cp-item-sub">{item.subtitle}</span>
              ) : null}
            </button>
          ))
        )}
      </div>

      <div className="cp-footer" aria-hidden="true">
        <span className="cp-footer-hints">
          <span className="cp-footer-hint">
            <kbd className="cp-kbd">↑↓</kbd> Navigate
          </span>
          <span className="cp-footer-hint">
            <kbd className="cp-kbd">↵</kbd> Open
          </span>
          <span className="cp-footer-hint">
            <kbd className="cp-kbd">Esc</kbd> Close
          </span>
        </span>
        <span>{items.length} {items.length === 1 ? "result" : "results"}</span>
      </div>
    </dialog>
  );
}
