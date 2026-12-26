import { usePaneKeys } from "../windows/paneScope";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  PanelLeftClose,
  Plus,
  Trash2,
} from "lucide-react";
import type { Folder, Space } from "../types";
import { PopupMenu, type MenuItem } from "./PopupMenu";
import { Ambience } from "./Ambience";
import "../styles/sidebar-plain.css";

interface SpaceSidebarProps {
  spaces: Space[];
  activeSpace: Space | null;
  folders: Folder[];
  activeFolderId: string | null;
  onSelectSpace: (spaceId: string) => void;
  onOpenSpacesView: () => void;
  onOpenCreateSpace: () => void;
  onSelectFolder: (folderId: string) => void;
  onOpenCreateFolder: () => void;
  onOpenRenameFolder: (folder: Folder) => void;
  onOpenMoveFolder: (folder: Folder) => void;
  onRequestDeleteFolder: (folder: Folder) => void;
  onOpenTrash: () => void;
  /** Closes the panel. */
  onCollapse?: () => void;
}

export function SpaceSidebar({
  spaces,
  activeSpace,
  folders,
  activeFolderId,
  onSelectSpace,
  onOpenSpacesView,
  onOpenCreateSpace,
  onSelectFolder,
  onOpenCreateFolder,
  onOpenRenameFolder,
  onOpenMoveFolder,
  onRequestDeleteFolder,
  onOpenTrash,
  onCollapse,
}: SpaceSidebarProps) {
  const ownsKeys = usePaneKeys();
  const [menuOpen, setMenuOpen] = useState(false);
  const [folderMenu, setFolderMenu] = useState<{ id: string; x: number; y: number; host: Element } | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const spaceTrigger = useRef<HTMLButtonElement | null>(null);
  const spaceMenu = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const choices = spaceMenu.current;
    const firstChoice = choices?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      ?? choices?.querySelector<HTMLButtonElement>("button");
    firstChoice?.focus();
    const handlePointerDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return;
      if (e.key === "Escape") {
        setMenuOpen(false);
        spaceTrigger.current?.focus();
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const menuFolder = folders.find((folder) => folder.id === folderMenu?.id);
  function folderChoices(folder: Folder): MenuItem[] {
    const choices: MenuItem[] = [
      {
        label: "Rename folder", icon: <Pencil />, testId: `rename-folder-btn-${folder.id}`,
        onSelect: () => onOpenRenameFolder(folder),
      },
    ];
    if (spaces.length > 1) {
      choices.push({
        label: "Move to space", icon: <FolderInput />, testId: `move-folder-btn-${folder.id}`,
        onSelect: () => onOpenMoveFolder(folder),
      });
    }
    choices.push({
      label: "Delete folder", icon: <Trash2 />, section: "delete", danger: true, testId: `delete-folder-btn-${folder.id}`,
      onSelect: () => onRequestDeleteFolder(folder),
    });
    return choices;
  }

  return (
    <aside className="sidebar-pane workspace-rail" aria-label="Spaces and Folders">
      <div className="workspace-wordmark">
        <span className="workspace-ant" aria-hidden="true" />
        <span>Margin Ant</span>
        {onCollapse ? <button type="button" className="rail-collapse" onClick={onCollapse} title="Hide this panel" aria-label="Hide folders"><PanelLeftClose size={15} /></button> : null}
      </div>
      <div className="space-header space-header-compact" ref={headerRef}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
        }}
      >
        <span className="rail-section-label">Current space</span>
        <div className="space-header-row">
          <button
            ref={spaceTrigger}
            type="button"
            className="space-switcher-trigger"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label={`Switch space, ${activeSpace?.name ?? "no current space"}`}
            title={activeSpace?.name ?? "Switch Space"}
            onClick={() => setMenuOpen((prev) => !prev)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setMenuOpen(true);
              }
            }}
            data-testid="space-switcher"
          >
            <span className="space-switcher-name" data-testid="active-space-name">
              {activeSpace?.name ?? "Choose a space"}
            </span>
            <ChevronDown size={15} className="space-switcher-chevron" />
          </button>

          <button
            type="button"
            className="all-spaces-btn"
            title="All Spaces"
            aria-label="Open All Spaces view"
            onClick={() => {
              setMenuOpen(false);
              onOpenSpacesView();
            }}
            data-testid="open-spaces-view-btn"
          >
            <LayoutGrid size={15} />
          </button>

          <button
            type="button"
            className="all-spaces-btn"
            title="New folder"
            aria-label="New folder"
            disabled={!activeSpace}
            onClick={() => {
              setMenuOpen(false);
              onOpenCreateFolder();
            }}
            data-testid="new-folder-top-btn"
          >
            <FolderPlus size={15} />
          </button>
        </div>

        {menuOpen ? (
          <div
            ref={spaceMenu}
            className="space-menu-popover"
            role="menu"
            aria-label="Switch space"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next = index + (event.key === "ArrowDown" ? 1 : -1);
              event.preventDefault();
              buttons[(next + buttons.length) % buttons.length]?.focus();
            }}
            data-testid="space-switcher-menu"
          >
            <div className="space-menu-section-label">Quick Switch</div>
            {spaces.map((space) => {
              const isActive = space.id === activeSpace?.id;
              return (
                <button
                  key={space.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isActive}
                  className={`space-menu-item${isActive ? " is-active" : ""}`}
                  onClick={() => {
                    setMenuOpen(false);
                    spaceTrigger.current?.focus();
                    if (!isActive) onSelectSpace(space.id);
                  }}
                  data-testid={`space-option-${space.id}`}
                >
                  <span className="space-menu-item-label">{space.name}</span>
                  {isActive ? <Check size={14} /> : null}
                </button>
              );
            })}

            <div className="space-menu-divider" />

            <button
              type="button"
              role="menuitem"
              className="space-menu-item"
              onClick={() => {
                setMenuOpen(false);
                onOpenSpacesView();
              }}
              data-testid="menu-all-spaces-btn"
            >
              <LayoutGrid size={14} />
              <span className="space-menu-item-label">Manage All Spaces</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="space-menu-item"
              onClick={() => {
                setMenuOpen(false);
                onOpenCreateSpace();
              }}
              data-testid="create-space-btn"
            >
              <Plus size={14} />
              <span className="space-menu-item-label">New Space</span>
            </button>
          </div>
        ) : null}
      </div>

      <section className="folders-section" aria-label="Folders">
        <div className="folders-header">
          <span className="rail-section-label">Folders</span>
          <button
            type="button"
            className="sidebar-icon-btn"
            onClick={onOpenCreateFolder}
            title="New Folder"
            aria-label="New folder"
            data-testid="create-folder-btn"
          >
            <Plus size={16} />
          </button>
        </div>

        <div className="folders-list scroller" data-testid="folders-list">
          {folders.map((folder) => {
            const isActive = folder.id === activeFolderId;
            return (
              <div
                key={folder.id}
                data-create-folder={folder.id}
                className={`folder-row${isActive ? " is-active" : ""}`}
                data-testid={`folder-item-${folder.id}`}
              >
                <button
                  type="button"
                  className="folder-select-btn"
                  title={folder.name}
                  onClick={() => onSelectFolder(folder.id)}
                  aria-current={isActive ? "page" : undefined}
                >
                  <FolderIcon size={15} className="folder-icon-glyph" />
                  <span className="folder-name">{folder.name}</span>
                  <span className="folder-count" aria-label={`${folder.note_count} ${folder.note_count === 1 ? "note" : "notes"}`}>
                    {folder.note_count}
                  </span>
                </button>

                <button
                  type="button"
                  className="rail-folder-options"
                  title="Folder options"
                  aria-label={`Options for ${folder.name}`}
                  aria-haspopup="menu"
                  aria-expanded={folderMenu?.id === folder.id}
                  onClick={(event) => {
                    const { left, bottom } = event.currentTarget.getBoundingClientRect();
                    const host = event.currentTarget.closest(".app-shell") ?? document.body;
                    setFolderMenu({ id: folder.id, x: left, y: bottom + 4, host });
                  }}
                >
                  <MoreHorizontal size={16} />
                </button>
              </div>
            );
          })}

          {folders.length === 0 ? (
            <div className="pane-empty-state">
              <p>No folders in this Space yet.</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={onOpenCreateFolder}
              >
                <FolderPlus size={14} />
                New Folder
              </button>
            </div>
          ) : null}
        </div>
      </section>
      <footer className="rail-footer">
        <Ambience />
        <button
          type="button"
          className="rail-trash"
          title="Open Trash"
          aria-label="Open Trash"
          data-testid="open-trash-btn"
          onClick={onOpenTrash}
        >
          <Trash2 size={15} />
          <span>Trash</span>
        </button>
      </footer>
      {folderMenu && menuFolder && (
        <PopupMenu
          at={folderMenu}
          host={folderMenu.host}
          label={`Options for ${menuFolder.name}`}
          items={folderChoices(menuFolder)}
          onClose={() => setFolderMenu(null)}
        />
      )}
    </aside>
  );
}
