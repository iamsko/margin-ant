import { usePaneKeys } from "../windows/paneScope";
import { useCoversPaused } from "../lib/coverMotion";
import { SpacesGrid, type SpaceActions } from "./SpacesGrid";
import { GroupNameDialog } from "./GroupNameDialog";
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Layers, Plus, Search, Settings, X } from "lucide-react";
import type { Folder, NoteSummary, SearchResult, Space, SpaceStack, ThemeMode } from "../types";
import { searchNotes } from "../lib/api";
import { ago, recentNotes, spaceFacts } from "../lib/spaceTile";
import type { AiBridge } from "../agent/AgentRoom";
import { LibraryRoomSwitch } from "./LibraryRoomSwitch";
import { ROOM_NAMES, ROOM_ORDER, modPreference, readEnabledRooms, type LibraryRoom, type RoomMod } from "./libraryRooms";
import { publishDestination, type Destination } from "../windows/navigation";
import { ModRoom } from "../mods/ModRoom";
import { modById } from "../mods/registry";
import "../styles/spaces.css";

// Rooms and Settings load the first time they are opened, keeping them out of the first paint.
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
  room: LibraryRoom;
  settingsFrom?: Exclude<Destination, "settings">;
  onNavigate: (to: Destination) => Promise<void>;
  onOpenVaultFolder: () => void;
  onBackupVault: () => void;
  onRestoreVault: () => void;
  /** What the Agent page needs to act on the app. */
  ai?: AiBridge;
}

const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();
const ARCHIVE_OPEN = "marginant.spaces.archiveOpen";

export function SpacesView(props: SpacesViewProps) {
  const ownsKeys = usePaneKeys();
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
      localStorage.setItem(modPreference(id), enabled ? "on" : "off");
      setExtraRooms(previous => ({ ...previous, [id]: enabled }));
    } catch (err) {
      setModError(String(err));
    } finally {
      setModBusy(false);
    }
  }

  const room = rooms.includes(props.room) ? props.room : "spaces";
  const settingsOpen = !!props.settingsFrom;
  const back = props.settingsFrom === "notes" && activeSpaceId ? "notes"
    : props.settingsFrom && props.settingsFrom !== "notes" && rooms.includes(props.settingsFrom) ? props.settingsFrom : "spaces";
  const selectRoom = (next: LibraryRoom) => void props.onNavigate(next);
  const openSettings = () => void props.onNavigate("settings");
  const openNotes = () => void props.onNavigate("notes");
  const [readerOpen, setReaderOpen] = useState(false);
  useLayoutEffect(() => {
    publishDestination(settingsOpen ? "settings" : room, !!activeSpaceId);
  }, [settingsOpen, room, activeSpaceId, enabledMods]);

  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (settingsOpen || room !== "spaces") return;
    const focusSearch = (event: KeyboardEvent) => {
      if (!ownsKeys(event)) return;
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

  // Every mod draws its own room; the Reading Room lives inside the library page below.
  const mod = modById(room);
  if (mod && !mod.inLibrary) return <ModRoom key={room} id={room} rooms={rooms} onNavigate={selectRoom} ai={props.ai} />;

  return (
    <main
      className="spaces-library"
      data-testid="spaces-view"
      data-library-room={room}
      data-room={room}
      data-reader-open={!settingsOpen && room === "reading" && readerOpen}
    >
      {settingsOpen && (
        <Suspense fallback={null}>
        <SettingsPage
          {...props}
          enabledMods={enabledMods}
          modBusy={modBusy}
          modError={modError}
          onToggleMod={toggleMod}
          roomName={back === "notes" ? "Notes" : ROOM_NAMES[back]}
          onBack={() => void props.onNavigate(back)}
        />
        </Suspense>
      )}

      <header hidden={settingsOpen || room === "spaces"} className="library-bar">
        <div className="library-bar-inner">
          {activeSpaceId && (
            <button
              type="button"
              className="library-back"
              onClick={openNotes}
              data-testid="spaces-view-back-btn"
            >
              <ArrowLeft size={14} /> Back to notes
            </button>
          )}
          <div className="library-tools">
            <button
              type="button"
              className="library-back"
              onClick={openSettings}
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
            <LibraryRoomSwitch rooms={rooms} room={room} onSelect={selectRoom} onAddRooms={openSettings} />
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
                <button type="button" className="library-quiet" onClick={openNotes} data-testid="spaces-view-back-btn">
                  <ArrowLeft size={15} aria-hidden="true" /> Notes
                </button>
              )}
              <button type="button" className="library-quiet is-icon" onClick={openSettings} aria-label="Settings" title="Settings">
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
