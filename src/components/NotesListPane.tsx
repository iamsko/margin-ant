import { useMemo, type RefObject } from "react";
import {
  FolderInput,
  Pencil,
  Pin,
  PinOff,
  Search,
  Tags,
  Trash2,
  X,
} from "lucide-react";
import type { Folder, NoteSummary, SearchResult, Space } from "../types";
import { GraphListRow, NewDocumentMenu, mergeGraphRows, useFolderGraphs } from "./FolderDocuments";
import type { GraphSummary } from "../graphs/graphApi";
import { formatRelativeTime } from "./timeUtils";
import { useNoteReorder } from "./useNoteReorder";
import "../styles/note-list-tools.css";

interface NotesListPaneProps {
  activeFolder: Folder | null;
  notes: NoteSummary[];
  activeNoteId: string | null;
  searchQuery: string;
  searchScope: "space" | "all";
  searchResults: SearchResult[];
  allNotes: NoteSummary[];
  isSearching: boolean;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onSearchQueryChange: (q: string) => void;
  onSearchScopeChange: (scope: "space" | "all") => void;
  onSelectNote: (noteId: string, options?: { newTab?: boolean }) => void;
  onSelectSearchResult: (
    result: SearchResult,
    options?: { newTab?: boolean }
  ) => void;
  onCreateNote: () => void;
  graphFolders: Folder[];
  graphSpaces: Space[];
  activeSpaceId: string | null;
  onOpenGraph: (graph: GraphSummary) => void;
  onCreateGraph: () => void;
  onOpenTags: (tag?: string) => void;
  onMoveWithinFolder: (noteId: string, targetId: string, after: boolean) => Promise<void>;
  onTogglePinNote: (note: NoteSummary) => void;
  onOpenRenameNote: (note: NoteSummary) => void;
  onOpenMoveNote: (note: NoteSummary) => void;
  onRequestDeleteNote: (note: NoteSummary) => void;
}

export function NotesListPane({
  activeFolder,
  notes,
  activeNoteId,
  searchQuery,
  searchScope,
  searchResults,
  allNotes,
  isSearching,
  searchInputRef,
  onSearchQueryChange,
  onSearchScopeChange,
  onSelectNote,
  onSelectSearchResult,
  onCreateNote,
  graphFolders, graphSpaces, activeSpaceId, onOpenGraph, onCreateGraph, onOpenTags,
  onMoveWithinFolder,
  onTogglePinNote,
  onOpenRenameNote,
  onOpenMoveNote,
  onRequestDeleteNote,
}: NotesListPaneProps) {
  const { listRef, announcement } = useNoteReorder(onMoveWithinFolder);
  const hasQuery = searchQuery.trim().length > 0;
  // "All Spaces" with an empty search box browses every note across spaces.
  const browseAll = !hasQuery && searchScope === "all";
  const showResults = hasQuery || browseAll;

  const browseResults = useMemo<SearchResult[]>(
    () =>
      [...allNotes]
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((n) => ({
          note_id: n.id,
          folder_id: n.folder_id,
          space_id: n.space_id,
          space_name: n.space_name,
          folder_name: n.folder_name,
          title: n.title,
          snippet: n.excerpt,
          updated_at: n.updated_at,
        })),
    [allNotes]
  );
  const resultList = hasQuery ? searchResults : browseResults;
  const folderId = showResults ? null : activeFolder?.id ?? null;
  const spaceId = showResults && searchScope === "space" ? activeSpaceId : null;
  const catalog = useFolderGraphs(folderId, spaceId, !!folderId || (showResults && (searchScope === "all" || !!spaceId)), graphFolders.map(f=>f.id).join(","));
  const query = searchQuery.trim().toLocaleLowerCase();
  const listedGraphs = catalog.graphs.filter(graph => !query || graph.title.toLocaleLowerCase().includes(query));
  const resultCount = resultList.length + listedGraphs.length;
  const createMenu = <NewDocumentMenu disabled={!activeFolder} onNote={onCreateNote} onGraph={onCreateGraph}/>;
  const renderGraph = (graph: GraphSummary) => {
    const folder = showResults && graphFolders.find(f=>f.id===graph.folderId);
    const space = folder && graphSpaces.find(s=>s.id===graph.spaceId);
    const breadcrumb = folder ? [space && space.name, folder.name].filter(Boolean).join(" / ") : undefined;
    return <GraphListRow key={`graph-${graph.id}`} graph={graph} breadcrumb={breadcrumb} onOpen={()=>onOpenGraph(graph)} onAction={catalog.onAction}/>;
  };

  const pinnedNotes = notes.filter((note) => note.is_pinned);
  const regularNotes = notes.filter((note) => !note.is_pinned);

  const renderNoteCard = (note: NoteSummary) => {
    const isActive = note.id === activeNoteId;
    return (
      <div
        key={note.id}
        className={`note-card${isActive ? " is-active" : ""}`}
        role="button"
        tabIndex={0}
        data-reorder-note={note.id}
        data-reorder-title={note.title || "Untitled Note"}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        title="Hold to drag, or use Alt+Up / Alt+Down to move"
        onClick={(e) =>
          onSelectNote(note.id, { newTab: e.ctrlKey || e.metaKey })
        }
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            onSelectNote(note.id, { newTab: true });
          }
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectNote(note.id);
          }
        }}
        data-testid={`note-item-${note.id}`}
      >
        <div className="note-card-top">
          <span className="note-card-title" title={note.title || "Untitled Note"}>
            {note.is_pinned ? (
              <Pin
                size={11}
                className="note-pin-indicator"
                aria-label="Pinned"
              />
            ) : null}
            <span className="note-card-title-text">
              {note.title || "Untitled Note"}
            </span>
          </span>
          <div className="note-card-actions">
            <button
              type="button"
              className="row-action-btn"
              title={note.is_pinned ? "Unpin Note" : "Pin Note"}
              aria-label={
                note.is_pinned
                  ? `Unpin note ${note.title || "Untitled Note"}`
                  : `Pin note ${note.title || "Untitled Note"}`
              }
              onClick={(e) => {
                e.stopPropagation();
                onTogglePinNote(note);
              }}
              data-testid={`pin-note-btn-${note.id}`}
            >
              {note.is_pinned ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
            <button
              type="button"
              className="row-action-btn"
              title="Rename Note"
              aria-label={`Rename note ${note.title || "Untitled Note"}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenRenameNote(note);
              }}
              data-testid={`rename-note-btn-${note.id}`}
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="row-action-btn"
              title="Move Note"
              aria-label={`Move note ${note.title || "Untitled Note"}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenMoveNote(note);
              }}
              data-testid={`move-note-btn-${note.id}`}
            >
              <FolderInput size={13} />
            </button>
            <button
              type="button"
              className="row-action-btn is-danger"
              title="Delete Note"
              aria-label={`Delete note ${note.title || "Untitled Note"}`}
              onClick={(e) => {
                e.stopPropagation();
                onRequestDeleteNote(note);
              }}
              data-testid={`delete-note-btn-${note.id}`}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        <div className="note-card-excerpt">{note.excerpt || "Empty note"}</div>

        <div className="note-card-meta">
          <span className="note-card-time">{formatRelativeTime(note.updated_at)}</span>
          {note.tags && note.tags.length > 0 ? (
            <span className="note-card-tags">
              {note.tags.slice(0, 3).map((tag) => (
                <button type="button" key={tag} className="note-tag-pill note-tag-link"
                  aria-label={`Browse tag #${tag}`}
                  data-testid={`note-tag-${note.id}-${tag}`}
                  onClick={(event) => { event.stopPropagation(); onOpenTags(tag); }}>
                  #{tag}
                </button>
              ))}
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <section className="notes-pane" aria-label="Notes List and Search">
      <div className="search-area">
        <div className="note-list-tools">
          <div className="search-input-wrap">
            <Search size={14} className="search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              className="search-input"
              placeholder="Search notes…"
              title="Search notes and graphs (Ctrl+F)"
              aria-label="Search notes and graphs"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              data-testid="search-input"
            />
            {hasQuery ? (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Clear search"
                onClick={() => onSearchQueryChange("")}
                data-testid="search-clear-btn"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>

          <button type="button" className="note-list-tags-btn" aria-haspopup="dialog"
            title="Browse and search tags" data-testid="open-tag-browser" onClick={() => onOpenTags()}>
            <Tags size={15} aria-hidden="true" />Tags
          </button>
        </div>

        <div
          className="search-scope-toggle"
          role="group"
          aria-label="Search scope"
        >
          <button
            type="button"
            className={`search-scope-btn${searchScope === "space" ? " is-active" : ""}`}
            onClick={() => onSearchScopeChange("space")}
            data-testid="search-scope-space"
          >
            Current Space
          </button>
          <button
            type="button"
            className={`search-scope-btn${searchScope === "all" ? " is-active" : ""}`}
            onClick={() => onSearchScopeChange("all")}
            data-testid="search-scope-all"
          >
            All Spaces
          </button>
        </div>
      </div>

      {showResults ? (
        <>
          <div className="notes-list-header">
            <span className="notes-list-title">
              {hasQuery && (isSearching || catalog.loading)
                ? "Searching…"
                : browseAll
                  ? `All spaces · ${resultCount} ${resultCount === 1 ? "item" : "items"}`
                  : `${resultCount} ${resultCount === 1 ? "result" : "results"}`}
            </span>
            {createMenu}
          </div>

          <div
            className="notes-scroll scroller"
            data-testid="search-results-list"
          >
            {mergeGraphRows(resultList, listedGraphs, result=>result.updated_at, (result) => {
              const isActive = result.note_id === activeNoteId;
              return (
                <div
                  key={result.note_id}
                  className={`note-card${isActive ? " is-active" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={(e) =>
                    onSelectSearchResult(result, {
                      newTab: e.ctrlKey || e.metaKey,
                    })
                  }
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onSelectSearchResult(result, { newTab: true });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectSearchResult(result);
                    }
                  }}
                  data-testid={`search-result-${result.note_id}`}
                >
                  <div className="note-card-top">
                    <span className="note-card-title" title={result.title || "Untitled Note"}>
                      <span className="note-card-title-text">
                        {result.title || "Untitled Note"}
                      </span>
                    </span>
                  </div>
                  {result.snippet ? (
                    <div className="note-card-excerpt">{result.snippet}</div>
                  ) : null}
                  <div className="note-card-meta">
                    <span className="note-card-breadcrumb">
                      {result.space_name} / {result.folder_name}
                    </span>
                    <span className="note-card-time">{formatRelativeTime(result.updated_at)}</span>
                  </div>
                </div>
              );
            }, renderGraph)}

            {!catalog.loading && !(hasQuery && isSearching) && resultCount === 0 ? (
              <div className="pane-empty-state">
                <p>
                  {hasQuery
                    ? `No notes or graphs match “${searchQuery.trim()}”.`
                    : "No notes or graphs in any space yet."}
                </p>
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="notes-list-header">
            <span
              className="notes-list-title"
              title={activeFolder?.name ?? "Notes"}
              data-testid="active-folder-title"
            >
              {activeFolder?.name ?? "Notes"}
            </span>
            {createMenu}
          </div>

          <div ref={listRef} className="notes-scroll scroller" data-testid="notes-list">
            {pinnedNotes.length > 0 ? (
              <>
                <div className="notes-group-label" data-testid="pinned-notes-label">
                  Pinned
                </div>
                {pinnedNotes.map(renderNoteCard)}
                {regularNotes.length + listedGraphs.length > 0 ? (
                  <div className="notes-group-label">In this folder</div>
                ) : null}
              </>
            ) : null}

            {mergeGraphRows(regularNotes, listedGraphs, note=>note.updated_at, renderNoteCard, renderGraph)}

            {activeFolder && !catalog.loading && notes.length + listedGraphs.length === 0 ? (
              <div className="pane-empty-state">
                <p>This folder has no notes or graphs yet.</p>
              </div>
            ) : null}
          </div>
          <span className="note-reorder-status" role="status">{announcement}</span>
        </>
      )}
      {catalog.feedback}
    </section>
  );
}
