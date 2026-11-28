import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  LibraryBig,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import type { Folder, Space } from "../types";
import { DayCalendar } from "./DayCalendar";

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
  dailySelectedDate: string | null;
  dailyRefreshKey: number;
  onSelectDay: (date: string) => void;
  onOpenDaily: () => void;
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
  dailySelectedDate,
  dailyRefreshKey,
  onSelectDay,
  onOpenDaily,
}: SpaceSidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <aside className="sidebar-pane" aria-label="Spaces and Folders">
      <div className="space-header space-header-compact" ref={headerRef}>
        <div className="space-header-row">
          <button
            type="button"
            className="space-switcher-trigger"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title={activeSpace?.name ?? "Switch Space"}
            onClick={() => setMenuOpen((prev) => !prev)}
            data-testid="space-switcher"
          >
            <span className="space-switcher-mark" aria-hidden="true"><LibraryBig size={17} /></span>
            <span className="space-switcher-identity">
              <span className="space-switcher-eyebrow">Space</span>
              <span className="space-switcher-name" data-testid="active-space-name">
                {activeSpace?.name ?? "No Space"}
              </span>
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
        </div>

        {menuOpen && activeSpace ? (
          <div
            className="space-menu-popover"
            role="menu"
            data-testid="space-switcher-menu"
          >
            <div className="space-menu-section-label">Quick Switch</div>
            {spaces.map((space) => {
              const isActive = space.id === activeSpace.id;
              return (
                <button
                  key={space.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isActive}
                  className={`space-menu-item${isActive ? " is-active" : ""}`}
                  onClick={() => {
                    setMenuOpen(false);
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
          <span className="folders-heading">Folders</span>
          <div className="folders-header-actions">
            <button
              type="button"
              className="sidebar-icon-btn"
              onClick={onOpenTrash}
              title="Trash"
              aria-label="Open Trash"
              data-testid="open-trash-btn"
            >
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              className="sidebar-icon-btn"
              onClick={onOpenCreateFolder}
              title="New Folder"
              data-testid="create-folder-btn"
            >
              <FolderPlus size={14} />
              <span>New</span>
            </button>
          </div>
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
                  <span className="folder-count">{folder.note_count}</span>
                </button>

                <div className="folder-actions">
                  <button
                    type="button"
                    className="row-action-btn"
                    title="Rename Folder"
                    aria-label={`Rename folder ${folder.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenRenameFolder(folder);
                    }}
                    data-testid={`rename-folder-btn-${folder.id}`}
                  >
                    <Pencil size={13} />
                  </button>
                  {spaces.length > 1 ? (
                    <button
                      type="button"
                      className="row-action-btn"
                      title="Move Folder to Space"
                      aria-label={`Move folder ${folder.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMoveFolder(folder);
                      }}
                      data-testid={`move-folder-btn-${folder.id}`}
                    >
                      <FolderInput size={13} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="row-action-btn is-danger"
                    title="Delete Folder"
                    aria-label={`Delete folder ${folder.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRequestDeleteFolder(folder);
                    }}
                    data-testid={`delete-folder-btn-${folder.id}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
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

      <DayCalendar
        selectedDate={dailySelectedDate}
        refreshKey={dailyRefreshKey}
        onSelectDate={onSelectDay}
        onOpenOverview={onOpenDaily}
      />
    </aside>
  );
}
