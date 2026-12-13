import { useCoversPaused } from "../lib/coverMotion";
import { SpacesGrid, type SpaceActions } from "./SpacesGrid";
import { GroupNameDialog } from "./GroupNameDialog";
import { flushSync } from "react-dom";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Layers, Plus, Search, Settings, X } from "lucide-react";
import type { Folder, NoteSummary, SearchResult, Space, SpaceStack, ThemeMode } from "../types";
import { searchNotes } from "../lib/api";
import { ago, recentNotes, spaceFacts } from "../lib/spaceTile";
import type { AiBridge } from "../agent/AgentRoom";
import { LibraryRoomSwitch, ROOM_OPEN, ROOM_ORDER, ROOM_PREFERENCE, SETTINGS_OPEN, readEnabledRooms, type LibraryRoom } from "./LibraryRoomSwitch";
import "../styles/spaces.css";
import type { RoomMod } from "./SettingsPage";

// Rooms and Settings load the first time they are opened, keeping them out of the first paint.
const CalendarRoom = lazy(() => import("../calendar/CalendarRoom").then(m => ({ default: m.CalendarRoom })));
const SkillTreeRoom = lazy(() => import("../mods/SkillTreeRoom").then(m => ({ default: m.SkillTreeRoom })));
const AgentRoom = lazy(() => import("../agent/AgentRoom").then(m => ({ default: m.AgentRoom })));
const FocusRoom = lazy(() => import("../focus/FocusRoom").then(m => ({ default: m.FocusRoom })));
const ReadingRoom = lazy(() => import("../reading/ReadingRoom").then(m => ({ default: m.ReadingRoom })));
const SettingsPage = lazy(() => import("./SettingsPage").then(m => ({ default: m.SettingsPage })));

interface SpacesViewProps extends SpaceActions {
  spaces: Space[];
  stacks: SpaceStack[];
  allFolders: Folder[];
  allNotes: NoteSummary[];
  activeSpaceId: string | null;
  theme: ThemeMode;
  onOpenNote: (noteId: string) => void;
  onSetTheme: (theme: ThemeMode) => void;
  onBackToNotes: () => void;
  onOpenVaultFolder: () => void;
  onBackupVault: () => void;
  onRestoreVault: () => void;
  /** What the Agent page needs to act on the app. */
  ai?: AiBridge;
}

const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();
const ARCHIVE_OPEN = "marginant.spaces.archiveOpen";

export function SpacesView(props: SpacesViewProps) {
  const { spaces, allFolders, activeSpaceId } = props;
  const coversPaused = useCoversPaused();
  const [extraRooms, setExtraRooms] = useState(readEnabledRooms);
  const enabledMods = extraRooms;
  const rooms = ROOM_ORDER.filter(id => id === "spaces" || enabledMods[id]);
  const [modBusy, setModBusy] = useState(false);
  const [namingGroup, setNamingGroup] = useState(false);
  const [modError, setModError] = useState("");

  async function toggleMod(id: RoomMod) {
    if (modBusy) return;
    const enabled = !enabledMods[id];
    setModBusy(true);
    setModError("");
    try {
      localStorage.setItem("folio." + id + "-mod", enabled ? "on" : "off");
      setExtraRooms(previous => ({ ...previous, [id]: enabled }));
      if (!enabled && requestedRoom === id) selectRoom("spaces");
    } catch (err) {
      setModError(String(err));
    } finally {
      setModBusy(false);
    }
  }

  const [requestedRoom, setRoom] = useState<LibraryRoom>(() => {
    try {
      const stored = localStorage.getItem(ROOM_PREFERENCE);
      if (ROOM_ORDER.includes(stored as LibraryRoom)) return stored as LibraryRoom;
      return "spaces";
    } catch {
      return "spaces";
    }
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const room = rooms.includes(requestedRoom) ? requestedRoom : "spaces";

  const [readerOpen, setReaderOpen] = useState(false);
  const motion = useRef<ViewTransition | null>(null);
  const selectRoom = useCallback((next: LibraryRoom, direction = 1) => {
    function change() {
      setRoom(next);
      try { localStorage.setItem(ROOM_PREFERENCE, next); } catch { /* session only */ }
    }
    motion.current?.skipTransition();
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      change();
      return;
    }
    document.documentElement.dataset.folioTurn = direction > 0 ? "forward" : "back";
    const transition = document.startViewTransition(() => flushSync(change));
    motion.current = transition;
    void transition.finished.finally(() => {
      if (motion.current === transition) {
        delete document.documentElement.dataset.folioTurn;
        motion.current = null;
      }
    });
  }, []);

  // The command palette can ask for a room or for Settings while this view is showing.
  useEffect(() => {
    const openRoom = (e: Event) => {
      const next = (e as CustomEvent<{ room?: LibraryRoom }>).detail?.room;
      if (!next || !ROOM_ORDER.includes(next)) return;
      setSettingsOpen(false);
      selectRoom(next);
    };
    // Settings shows over the Spaces and Reading Room pages; the other rooms are left for Spaces first.
    const openSettings = () => {
      if (room !== "spaces" && room !== "reading") selectRoom("spaces");
      setSettingsOpen(true);
    };
    window.addEventListener(ROOM_OPEN, openRoom);
    window.addEventListener(SETTINGS_OPEN, openSettings);
    return () => { window.removeEventListener(ROOM_OPEN, openRoom); window.removeEventListener(SETTINGS_OPEN, openSettings); };
  }, [room, selectRoom]);

  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (settingsOpen || room !== "spaces") return;
    const focusSearch = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "f" ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector("dialog[open]")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", focusSearch, true);
    return () => window.removeEventListener("keydown", focusSearch, true);
  }, [room, settingsOpen]);

  const query = fold(search.trim());
  const matches = query
    ? spaces.filter(space =>
        fold(space.name).includes(query) ||
        allFolders.some(folder => folder.space_id === space.id && fold(folder.name).includes(query))
      )
    : null;
  const shown = spaces.filter(space => !space.archived);
  const putAway = spaces.filter(space => space.archived);
  const facts = useMemo(() => spaceFacts(props.allNotes), [props.allNotes]);
  const recent = useMemo(() => recentNotes(props.allNotes, 3, new Set(putAway.map(space => space.id))), [props.allNotes, putAway]);
  const [archiveOpen, setArchiveOpen] = useState(() => { try { return localStorage.getItem(ARCHIVE_OPEN) === "1"; } catch { return false; } });
  const toggleArchive = () => setArchiveOpen(was => { try { localStorage.setItem(ARCHIVE_OPEN, was ? "0" : "1"); } catch { /* session only */ } return !was; });

  // Notes whose titles or words match, found by the vault's own search.
  const [hits, setHits] = useState<SearchResult[] | null>(null);
  useEffect(() => {
    const words = search.trim();
    if (words.length < 2 || room !== "spaces") { setHits(null); return; }
    let live = true;
    const wait = window.setTimeout(() => {
      searchNotes(words).then(found => { if (live) setHits(found.slice(0, 12)); }).catch(() => { if (live) setHits([]); });
    }, 140);
    return () => { live = false; window.clearTimeout(wait); };
  }, [search, room]);

  if (room === "agent") return <Suspense fallback={null}><AgentRoom rooms={rooms} onNavigate={selectRoom} ai={props.ai} /></Suspense>;

  if (room === "skills") return <Suspense fallback={null}><SkillTreeRoom rooms={rooms} onNavigate={selectRoom} ai={props.ai} /></Suspense>;

  if (room === "focus") {
    return <Suspense fallback={null}><FocusRoom rooms={rooms} onNavigate={selectRoom} /></Suspense>;
  }

  if (room === "calendar") {
    return <Suspense fallback={null}><CalendarRoom rooms={rooms} onNavigate={selectRoom} /></Suspense>;
  }

  return (
    <main
      className="spaces-library"
      data-testid="spaces-view"
      data-library-room={room}
      data-room={room}
      data-reader-open={room === "reading" && readerOpen}
    >
      {settingsOpen && (
        <Suspense fallback={null}>
        <SettingsPage
          {...props}
          enabledMods={enabledMods}
          modBusy={modBusy}
          modError={modError}
          onToggleMod={toggleMod}
          roomName={
            room === "reading" ? "Reading Room" : "Spaces"
          }
          onBack={() => {
            setSettingsOpen(false);
            requestAnimationFrame(() => settingsButton.current?.focus());
          }}
        />
        </Suspense>
      )}

      <header hidden={settingsOpen || room === "spaces"} className="library-bar">
        <div className="library-bar-inner">
          {activeSpaceId && (
            <button
              type="button"
              className="library-back"
              onClick={props.onBackToNotes}
              data-testid="spaces-view-back-btn"
            >
              <ArrowLeft size={14} /> Back to notes
            </button>
          )}
          <div className="library-tools">
            <button
              ref={room === "spaces" ? undefined : settingsButton}
              type="button"
              className="library-back"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={14} /> Settings
            </button>
          </div>
        </div>
      </header>

      <div
        hidden={settingsOpen}
        style={settingsOpen ? { display: "none" } : undefined}
        className="library-scroll scroller"
      >
        <div className="library-frame">
          <header className="library-masthead">
            <LibraryRoomSwitch rooms={rooms} room={room} onSelect={selectRoom} onAddRooms={() => setSettingsOpen(true)} />
            {room === "spaces" && (
              <div className="library-actions">
              <div className="library-filter">
                <Search size={14} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label="Search spaces and notes"
                  placeholder="Search"
                  data-testid="spaces-search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  onKeyDown={event => { if (event.key === "Escape" && search) { event.preventDefault(); setSearch(""); } }}
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch("");
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button type="button" className="library-quiet" onClick={props.onOpenCreateSpace} data-testid="space-tile-new">
                <Plus size={15} aria-hidden="true" /> New space
              </button>
              <button type="button" className="library-quiet" onClick={() => setNamingGroup(true)} data-testid="group-new">
                <Layers size={15} aria-hidden="true" /> New group
              </button>
              {activeSpaceId && (
                <button type="button" className="library-quiet" onClick={props.onBackToNotes} data-testid="spaces-view-back-btn">
                  <ArrowLeft size={15} aria-hidden="true" /> Notes
                </button>
              )}
              <button ref={settingsButton} type="button" className="library-quiet is-icon" onClick={() => setSettingsOpen(true)} aria-label="Settings" title="Settings">
                <Settings size={16} aria-hidden="true" />
              </button>
              </div>
            )}
          </header>

          <div className="library-room-stage">
            {room === "spaces" && (
              <div
                className="library-room-pane is-spaces space-page"
                data-active={room === "spaces"}
                inert={room !== "spaces"}
                aria-hidden={room !== "spaces"}
              >
                {!query && recent.length > 0 && (
                  <section className="space-recent" aria-label="Recent notes">
                    {recent.map(n => (
                      <button key={n.id} type="button" onClick={() => props.onOpenNote(n.id)} data-testid={`recent-${n.id}`}>
                        <b dir="auto">{n.title.trim() || "Untitled"}</b>
                        <span dir="auto">{n.space_name} · {ago(n.updated_at)}</span>
                      </button>
                    ))}
                  </section>
                )}
                <section aria-label="Your spaces">
                  {query && hits && hits.length > 0 && (
                    <div className="space-hits" aria-label="Notes">
                      <h2>Notes</h2>
                      <ul>
                        {hits.map(hit => (
                          <li key={hit.note_id}>
                            <button type="button" onClick={() => props.onOpenNote(hit.note_id)}>
                              <b dir="auto">{hit.title.trim() || "Untitled"}</b>
                              <small dir="auto">{hit.space_name} · {hit.folder_name}</small>
                              {hit.snippet && <span dir="auto">{hit.snippet.replace(/<\/?mark>/g, "")}</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                      {matches && matches.length > 0 && <h2>Spaces</h2>}
                    </div>
                  )}
                  {(query ? matches!.length > 0 : shown.length > 0) ? (
                    <SpacesGrid
                      {...props}
                      spaces={shown}
                      folders={allFolders}
                      matches={matches}
                      facts={facts}
                      playing={!coversPaused}
                    />
                  ) : query ? (hits && hits.length > 0 ? null : (
                    <div className="library-empty" data-testid="spaces-no-matches">
                      <div className="library-empty-body">
                        <h3>Nothing found</h3>
                        <p>No space, folder or note matched &ldquo;{search.trim()}&rdquo;.</p>
                        <button
                          type="button"
                          className="library-empty-reset"
                          onClick={() => {
                            setSearch("");
                            searchRef.current?.focus();
                          }}
                        >
                          Clear search
                        </button>
                      </div>
                    </div>
                  )) : putAway.length > 0 ? null : (
                    <div className="library-empty is-blank-slate" data-testid="spaces-no-matches">
                      <div className="library-empty-body">
                        <h3>Begin your first space</h3>
                        <p>
                          Create a dedicated space for a subject, project, or personal archive. Every
                          space keeps its own folders, notes, and local files cleanly organized.
                        </p>
                        <button
                          type="button"
                          className="library-empty-cta"
                          data-testid="spaces-empty-create-btn"
                          onClick={props.onOpenCreateSpace}
                        >
                          <Plus size={15} /> Create a space
                        </button>
                      </div>
                    </div>
                  )}
                </section>
                {!query && putAway.length > 0 && (
                  <section className="space-archive" aria-label="Archived spaces">
                    <button type="button" className="space-archive-toggle" aria-expanded={archiveOpen} onClick={toggleArchive}>
                      <ChevronDown size={15} aria-hidden="true" /> Archived <span>{putAway.length}</span>
                    </button>
                    {archiveOpen && (
                      <SpacesGrid {...props} spaces={putAway} folders={allFolders} matches={null} facts={facts} archived playing={!coversPaused} />
                    )}
                  </section>
                )}
              </div>
            )}

            {room === "reading" && (
              <div
                className="library-room-pane is-reading"
                data-active={room === "reading"}
                inert={room !== "reading"}
                aria-hidden={room !== "reading"}
              >
                <Suspense fallback={null}><ReadingRoom active={room === "reading"} onReaderOpenChange={setReaderOpen} /></Suspense>
              </div>
            )}
          </div>
        </div>
      </div>
      {namingGroup && <GroupNameDialog onCreate={props.onCreateStack} onClose={() => setNamingGroup(false)} />}
    </main>
  );
}
