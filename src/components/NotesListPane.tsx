import { Fragment, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { AppWindow, ArrowDown, ArrowUp, ChevronRight, Ellipsis, FileText, FolderInput, Pencil, Pin, PinOff, Search, SquarePen, Trash2, X } from "lucide-react";
import { openItemWindow } from "../windows/itemWindows";
import type { Folder, NoteSummary, SearchResult } from "../types";
import { BASE_X, CARD_H, CARD_STEP, MAX_VOID, SLACK, cleanExcerpt, layoutSpots, readSpots, rowTime, settle, splitMatches, type Spot } from "./noteListModel";
import { PopupMenu, type MenuItem } from "./PopupMenu";
import { useFreePlacement } from "./useFreePlacement";
import "../styles/note-list-plain.css";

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
  onSelectSearchResult: (result: SearchResult, options?: { newTab?: boolean }) => void;
  onCreateNote: () => void;
  onMoveWithinFolder: (noteId: string, targetId: string, after: boolean) => Promise<void>;
  onTogglePinNote: (note: NoteSummary) => void;
  onOpenRenameNote: (note: NoteSummary) => void;
  onOpenMoveNote: (note: NoteSummary) => void;
  onRequestDeleteNote: (note: NoteSummary) => void;
}

function Marked({ text, query }: { text: string; query: string }) {
  return <>{splitMatches(text, query).map((part, i) => part.hit
    ? <mark key={i}>{part.text}</mark>
    : <Fragment key={i}>{part.text}</Fragment>)}</>;
}

function walkRows(event: KeyboardEvent<HTMLElement>, searchBox: HTMLInputElement | null) {
  if (event.key === "Escape") {
    searchBox?.focus();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".note-card"));
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) next.focus();
  else if (event.key === "ArrowUp") searchBox?.focus();
}

interface IndexRowProps {
  title: string;
  active: boolean;
  query?: string;
  pinned?: boolean;
  secondary: ReactNode;
  location?: ReactNode;
  date: string;
  timeLabel: string;
  testId: string;
  onOpen: (newTab: boolean) => void;
  onRename?: () => void;
}

function IndexRow({ title, active, query = "", pinned, secondary, location, date, timeLabel, testId, onOpen, onRename }: IndexRowProps) {
  const name = title.trim() || "Untitled";
  return (
    <div
      className={`note-card index-note${active ? " is-active" : ""}`}
      role="button"
      tabIndex={0}
      aria-current={active ? "true" : undefined}
      data-testid={testId}
      onClick={event => onOpen(event.ctrlKey || event.metaKey)}
      onDoubleClick={onRename}
      onAuxClick={event => {
        if (event.button === 1) { event.preventDefault(); onOpen(true); }
      }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(event.ctrlKey || event.metaKey);
        }
      }}
    >
      <svg className="index-paper" viewBox="0 0 24 30" fill="none" aria-hidden="true">
        <path className="index-paper-sheet" d="M4.25 2.75h10L20 8.5v17.75a1 1 0 0 1-1 1H4.25a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1Z"/>
        <path d="M14 3v6h5.7M7.5 13.4h8.25M7.5 17.4h6"/>
      </svg>
      <div className="index-note-copy">
        <div className="index-note-top">
          <span className="index-note-title" title={name}><Marked text={name} query={query} /></span>
          {pinned && <Pin size={10} className="index-note-pin" aria-label="Pinned"/>}
          {timeLabel && <time className="index-note-time" dateTime={date} title={new Date(date).toLocaleString()}>{timeLabel}</time>}
        </div>
        <div className="index-note-secondary">{secondary}</div>
        {location && <div className="index-note-location">{location}</div>}
      </div>
    </div>
  );
}

function NoteLocation({ result }: { result: SearchResult }) {
  return <span className="index-location" title={`${result.space_name} / ${result.folder_name}`}>
    <span>{result.space_name}</span><ChevronRight size={10} aria-hidden="true"/><span>{result.folder_name}</span>
  </span>;
}

/** In open space an arrow nudges the note. Against its neighbour it swaps their places. */
function nudgeNote(spots: Record<string, Spot>, id: string, direction: -1 | 1): Record<string, Spot> {
  const spot = spots[id];
  const ids = Object.keys(spots).sort((a, b) => spots[a].y - spots[b].y);
  const neighborId = ids[ids.indexOf(id) + direction];
  if (neighborId) {
    const neighbor = spots[neighborId];
    const gap = Math.abs(neighbor.y - spot.y) - CARD_STEP;
    if (gap <= 0) {
      return { [id]: { ...spot, y: neighbor.y }, [neighborId]: { ...neighbor, y: spot.y } };
    }
    return { [id]: { ...spot, y: spot.y + direction * Math.min(24, gap) } };
  }
  const bottomLimit = Math.max(0, ...ids.filter(key => key !== id).map(key => spots[key].y)) + MAX_VOID;
  return { [id]: { ...spot, y: Math.max(0, Math.min(bottomLimit, spot.y + direction * 24)) } };
}

export function NotesListPane({
  activeFolder, notes, activeNoteId, searchQuery, searchScope, searchResults, allNotes, isSearching,
  searchInputRef, onSearchQueryChange, onSearchScopeChange, onSelectNote, onSelectSearchResult,
  onCreateNote, onTogglePinNote, onOpenRenameNote, onOpenMoveNote, onRequestDeleteNote,
}: NotesListPaneProps) {
  const [placed, setPlaced] = useState<Record<string, Spot>>(() => {
    try { return readSpots(localStorage.getItem("marginant.notes.free")); } catch { return {}; }
  });
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const noteIds = notes.map(note => note.id);
  const spots = layoutSpots(noteIds, placed);
  const savePlacement = (update: (current: Record<string, Spot>) => Record<string, Spot>) => setPlaced(prev => {
    const current = layoutSpots(noteIds, prev);
    const next = { ...prev, ...current, ...update(current) };
    try { localStorage.setItem("marginant.notes.free", JSON.stringify(next)); } catch { /* Session-only placement. */ }
    return next;
  });
  const putAt = (id: string, x: number, y: number) => savePlacement(current => {
    const others = Object.entries(current).filter(([key]) => key !== id).map(([, value]) => value.y);
    return { [id]: { x: Math.max(-SLACK, Math.min(SLACK, Math.round(x))), y: settle(y, others) } };
  });
  const { listRef } = useFreePlacement(putAt);
  const hasQuery = searchQuery.trim().length > 0;
  const showResults = hasQuery || searchScope === "all";
  const browsable = useMemo<SearchResult[]>(() => [...allNotes]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map(note => ({
      note_id: note.id, folder_id: note.folder_id, space_id: note.space_id,
      space_name: note.space_name, folder_name: note.folder_name,
      title: note.title, snippet: note.excerpt, updated_at: note.updated_at,
    })), [allNotes]);
  const results = hasQuery ? searchResults : browsable;
  const count = showResults ? results.length : notes.length;
  const heading = hasQuery ? "Search results" : searchScope === "all" ? "All notes" : activeFolder?.name || "Notes";
  const now = new Date();
  const menuNote = !showResults && menu && notes.find(note => note.id === menu.id);

  const actionsFor = (note: NoteSummary): MenuItem[] => {
    const spot = spots[note.id];
    const items: MenuItem[] = [
      { label: "Open in a new window", icon: <AppWindow/>, section: "note", testId: `window-note-btn-${note.id}`, onSelect: () => void openItemWindow("note", note.id, note.title) },
      { label: "Rename", icon: <Pencil/>, section: "note", testId: `rename-note-btn-${note.id}`, onSelect: () => onOpenRenameNote(note) },
      { label: note.is_pinned ? "Unpin note" : "Pin note", icon: note.is_pinned ? <PinOff/> : <Pin/>, section: "note", testId: `pin-note-btn-${note.id}`, onSelect: () => onTogglePinNote(note) },
      { label: "Move to folder…", icon: <FolderInput/>, section: "note", testId: `move-note-btn-${note.id}`, onSelect: () => onOpenMoveNote(note) },
    ];
    if (spot.y > 0) items.push({ label: "Move up", icon: <ArrowUp/>, section: "position", testId: `up-note-btn-${note.id}`, onSelect: () => savePlacement(current => nudgeNote(current, note.id, -1)) });
    items.push(
      { label: "Move down", icon: <ArrowDown/>, section: "position", testId: `down-note-btn-${note.id}`, onSelect: () => savePlacement(current => nudgeNote(current, note.id, 1)) },
      { label: "Delete note", icon: <Trash2/>, danger: true, section: "delete", testId: `delete-note-btn-${note.id}`, onSelect: () => onRequestDeleteNote(note) },
    );
    return items;
  };

  return (
    <section className="notes-pane note-index" aria-label="Notes List and Search">
      <header className="index-header">
        <div className="index-heading-row">
          <h2 className="index-heading" data-testid={showResults ? undefined : "active-folder-title"} title={heading}>{heading}</h2>
          <span className="index-total" aria-live="polite" aria-atomic="true">
            <span aria-hidden="true">{hasQuery && isSearching ? "…" : count}</span>
            <span className="index-sr-only">{hasQuery && isSearching ? "Searching" : `${count} ${count === 1 ? "note" : "notes"}`}</span>
          </span>
          <button className="index-compose" type="button" title="New note" aria-label="New note" disabled={!activeFolder} onClick={onCreateNote}>
            <SquarePen size={15} strokeWidth={1.7} aria-hidden="true"/>
          </button>
        </div>
        <div className="index-scope" role="group" aria-label="Search scope">
          {(["space", "all"] as const).map(scope => <button key={scope} type="button"
            aria-pressed={searchScope === scope}
            data-testid={`search-scope-${scope}`}
            onClick={() => { setMenu(null); onSearchScopeChange(scope); }}>
            {scope === "space" ? "This space" : "All spaces"}
          </button>)}
        </div>
        <div className="index-search">
          <Search size={15} strokeWidth={1.65} aria-hidden="true"/>
          <input ref={searchInputRef} type="search" placeholder="Search notes" aria-label="Search notes" title="Search notes (Ctrl+F)"
            value={searchQuery} data-testid="search-input"
            onChange={event => { setMenu(null); onSearchQueryChange(event.target.value); }}
            onKeyDown={event => {
              if (event.key === "Escape") {
                if (searchQuery) onSearchQueryChange(""); else event.currentTarget.blur();
              } else if (event.key === "ArrowDown") {
                const first = event.currentTarget.closest(".notes-pane")?.querySelector<HTMLElement>(".note-card");
                if (first) { event.preventDefault(); first.focus(); }
              }
            }}
          />
          {searchQuery ? <button type="button" aria-label="Clear search" data-testid="search-clear-btn"
            onClick={() => { onSearchQueryChange(""); searchInputRef.current?.focus(); }}><X size={14}/></button>
            : <kbd aria-hidden="true">Ctrl F</kbd>}
        </div>
      </header>
      {showResults ? (
        <div key="results" className="notes-scroll scroller index-results" data-testid="search-results-list"
          onKeyDown={event => walkRows(event, searchInputRef.current)}>
          {results.map(result => {
            const preview = hasQuery ? result.snippet.trim() : cleanExcerpt(result.title, result.snippet);
            const hasSnippet = Boolean(preview) && (hasQuery || preview !== "No text yet");
            return <div key={result.note_id} className="index-entry">
              <IndexRow active={result.note_id === activeNoteId} query={searchQuery} title={result.title}
                timeLabel={rowTime(result.updated_at, now)} date={result.updated_at}
                secondary={hasSnippet ? <Marked text={preview} query={searchQuery}/> : <NoteLocation result={result}/>}
                location={hasSnippet ? <NoteLocation result={result}/> : undefined}
                testId={`search-result-${result.note_id}`} onOpen={newTab => onSelectSearchResult(result, { newTab })}/>
            </div>;
          })}
          {!(hasQuery && isSearching) && !count && <div className="index-empty">
            <Search size={24} strokeWidth={1.2} aria-hidden="true"/>
            <p>{hasQuery ? `No notes match “${searchQuery.trim()}”.` : "No notes in any space yet."}</p>
          </div>}
        </div>
      ) : (
        <div key="folder" ref={listRef} className="notes-scroll scroller index-folder" data-testid="notes-list"
          onKeyDown={event => walkRows(event, searchInputRef.current)}>
          {!!count && <div className="notes-free" style={{ height: Math.max(...notes.map(note => spots[note.id].y)) + CARD_H + 18 }}>
            {[...notes].sort((a, b) => spots[a.id].y - spots[b.id].y).map(note => {
              const spot = spots[note.id];
              const excerpt = cleanExcerpt(note.title, note.excerpt);
              return <div key={note.id} className="index-entry" data-free-note={note.id} title="Drag to reposition"
                style={{ left: BASE_X + spot.x, top: spot.y, height: CARD_H }}>
                <IndexRow active={note.id === activeNoteId} title={note.title} pinned={note.is_pinned}
                  date={note.updated_at} timeLabel={rowTime(note.updated_at, now)} secondary={excerpt}
                  testId={`note-item-${note.id}`} onOpen={newTab => onSelectNote(note.id, { newTab })}
                  onRename={() => onOpenRenameNote(note)}/>
                <button className="index-more" aria-label={`More actions for ${note.title || "Untitled"}`}
                  title="Note actions" aria-haspopup="menu" aria-expanded={menu?.id === note.id} type="button"
                  onClick={event => {
                    const element = event.currentTarget;
                    const rect = element.getBoundingClientRect();
                    element.focus();
                    setMenu({ id: note.id, at: { x: rect.right - 196, y: rect.bottom + 2 } });
                  }}><Ellipsis size={16} aria-hidden="true"/></button>
              </div>;
            })}
          </div>}
          {activeFolder && !count && <div className="index-empty">
            <FileText size={25} strokeWidth={1.2} aria-hidden="true"/><p>This folder has no notes yet.</p>
            <button type="button" onClick={onCreateNote}>Create a note</button>
          </div>}
        </div>
      )}
      {menu && menuNote && <PopupMenu at={menu.at} host={document.body} label="Note actions"
        items={actionsFor(menuNote)} onClose={() => setMenu(null)}/>}
    </section>
  );
}
