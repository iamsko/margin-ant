import { flushSync } from "react-dom";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Archive, ArrowDownToLine, ArrowLeft, ArrowUpRight, ChevronDown, Database,
  FolderOpen, ImageOff, ImagePlus, MoreHorizontal, Pencil, Plus,
  RotateCcw, Search, Settings, Trash2, X,
} from "lucide-react";
import type { Folder, NoteSummary, Space, ThemeMode } from "../types";
import { formatRelativeTime } from "./timeUtils";
import { DiaryRoom } from "../diary/DiaryRoom";
import { ReadingRoom } from "../reading/ReadingRoom";
import { SecondBrainRoom } from "../second-brain/SecondBrainRoom";
import { LibraryRoomSwitch, ROOM_ORDER, ROOM_PREFERENCE, type LibraryRoom } from "./LibraryRoomSwitch";
import "../styles/spaces.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SettingsPage, type RoomMod } from "./SettingsPage";

interface SpacesViewProps {
  spaces: Space[];
  allFolders: Folder[];
  notes: NoteSummary[];
  activeFolder: Folder | null;
  activeSpaceId: string | null;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  onOpenSpace: (spaceId: string) => void;
  onOpenNote: (note: NoteSummary) => void;
  onCreateNote: () => void;
  onBackToNotes: () => void;
  onOpenCreateSpace: () => void;
  onOpenRenameSpace: (space: Space) => void;
  onPickSpaceCover: (space: Space) => void;
  onClearSpaceCover: (space: Space) => void;
  onExportSpaceZip: (space: Space) => void;
  onRequestDeleteSpace: (space: Space) => void;
  onOpenVaultFolder: () => void;
  onBackupVault: () => void;
  onRestoreVault: () => void;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const number = new Intl.NumberFormat();
const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();
const SPACE_SORT_KEY = "folio.spaces.sort";

function previewExcerpt(note: NoteSummary) {
  const comparable = (text: string) => fold(text.trim()).replace(/[\p{P}\s]+$/gu, "").replace(/\s+/g, " ");
  const excerpt = note.excerpt.trim();
  return comparable(excerpt) === comparable(note.title) ? "" : excerpt;
}

function formatFolioIndex(index: number) {
  return String(index + 1).padStart(2, "0");
}

function ActionMenu({ label, trigger, children }: {
  label: string;
  trigger: ReactNode;
  children: (run: (action: () => void) => void) => ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  function run(action: () => void) {
    if (details.current) details.current.open = false;
    summary.current?.focus();
    action();
  }
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (details.current && !details.current.contains(event.target as Node)) details.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <details
      ref={details}
      className="library-menu"
      onToggle={event => setOpen(event.currentTarget.open)}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
      onKeyDown={event => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        run(() => {});
      }}
    >
      <summary ref={summary} aria-label={label} title={label}>{trigger}</summary>
      <div className="library-menu-items">{children(run)}</div>
    </details>
  );
}

function dateValue(iso: string) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : -Infinity;
}

function catalog(spaces: Space[], folders: Folder[], notes: NoteSummary[]) {
  const entries = spaces.map(space => ({
    space,
    folders: [] as Folder[],
    noteCount: 0,
    latest: null as NoteSummary | null,
  }));
  const byId = new Map(entries.map(entry => [entry.space.id, entry]));
  for (const folder of folders) {
    const entry = byId.get(folder.space_id);
    if (entry) {
      entry.folders.push(folder);
      entry.noteCount += folder.note_count;
    }
  }
  const recent = notes
    .filter(note => byId.has(note.space_id))
    .sort((a, b) => dateValue(b.updated_at) - dateValue(a.updated_at) || collator.compare(a.title, b.title));
  for (const note of recent) {
    const entry = byId.get(note.space_id);
    if (entry && !entry.latest) entry.latest = note;
  }
  for (const entry of entries) entry.folders.sort((a, b) => collator.compare(a.name, b.name));
  return {
    entries,
    recent: recent.slice(0, 5),
    noteCount: entries.reduce((total, entry) => total + entry.noteCount, 0),
    folderCount: entries.reduce((total, entry) => total + entry.folders.length, 0),
  };
}

export function SpacesView(props: SpacesViewProps) {
  const { spaces, allFolders, notes, activeSpaceId, onOpenSpace, onOpenNote } = props;
  const [brainEnabled, setBrainEnabled] = useState<boolean | null>(null);
  const [extraRooms, setExtraRooms] = useState(() => {
    try {
      return {
        reading: localStorage.getItem("folio.reading-mod") === "on",
        diary: localStorage.getItem("folio.diary-mod") === "on",
      };
    } catch {
      return { reading: false, diary: false };
    }
  });
  const enabledMods = { ...extraRooms, "second-brain": brainEnabled === true };
  const rooms = ROOM_ORDER.filter(id => id === "spaces" || enabledMods[id]);
  const [modBusy, setModBusy] = useState(false);
  const [modError, setModError] = useState("");

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const enabled = isTauri()
          ? await invoke<boolean>("get_brain_mod_enabled")
          : localStorage.getItem("folio.brain-mod") === "on";
        if (mounted) setBrainEnabled(enabled);
      } catch (err) {
        if (mounted) setModError(String(err));
      }
    }
    void load();
    return () => { mounted = false; };
  }, []);

  async function toggleMod(id: RoomMod) {
    if (modBusy) return;
    const enabled = !enabledMods[id];
    setModBusy(true);
    setModError("");
    try {
      if (id === "second-brain") {
        if (isTauri()) await invoke("set_brain_mod_enabled", { enabled });
        else localStorage.setItem("folio.brain-mod", enabled ? "on" : "off");
        setBrainEnabled(enabled);
      } else {
        localStorage.setItem("folio." + id + "-mod", enabled ? "on" : "off");
        setExtraRooms(previous => ({ ...previous, [id]: enabled }));
      }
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
      if (stored === "diary" || stored === "reading" || stored === "second-brain") return stored;
      return "spaces";
    } catch {
      return "spaces";
    }
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const room = rooms.includes(requestedRoom) ? requestedRoom : "spaces";

  const [readerOpen, setReaderOpen] = useState(false);
  const [brainOpen, setBrainOpen] = useState(false);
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

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState(() => {
    try { return localStorage.getItem(SPACE_SORT_KEY) === "recent" ? "recent" : "name"; }
    catch { return "name"; }
  });
  function chooseSort(next: string) {
    setSort(next);
    try { localStorage.setItem(SPACE_SORT_KEY, next); } catch { /* Session sorting still works. */ }
  }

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

  const directoryId = useId();
  const { entries, recent, noteCount, folderCount } = useMemo(
    () => catalog(spaces, allFolders, notes),
    [spaces, allFolders, notes]
  );
  const query = fold(search.trim());
  const matching = entries
    .filter(
      ({ space, folders }) =>
        !query ||
        fold(space.name).includes(query) ||
        folders.some(folder => fold(folder.name).includes(query))
    )
    .sort((a, b) => {
      if (sort === "recent") {
        const delta =
          (b.latest ? dateValue(b.latest.updated_at) : -Infinity) -
          (a.latest ? dateValue(a.latest.updated_at) : -Infinity);
        if (delta) return delta;
      }
      return collator.compare(a.space.name, b.space.name);
    });

  function management(space: Space) {
    return (
      <ActionMenu label={`Manage ${space.name}`} trigger={<MoreHorizontal size={16} aria-hidden="true" />}>
        {run => (
          <>
            <button
              type="button"
              data-testid={`space-card-rename-${space.id}`}
              onClick={() => run(() => props.onOpenRenameSpace(space))}
            >
              <Pencil /> Rename
            </button>
            <button
              type="button"
              data-testid={`space-card-set-cover-${space.id}`}
              onClick={() => run(() => props.onPickSpaceCover(space))}
            >
              <ImagePlus /> {space.cover_url ? "Change cover" : "Add cover"}
            </button>
            {space.cover_url && (
              <button
                type="button"
                data-testid={`space-card-clear-cover-${space.id}`}
                onClick={() => run(() => props.onClearSpaceCover(space))}
              >
                <ImageOff /> Remove cover
              </button>
            )}
            <button
              type="button"
              data-testid={`space-card-export-${space.id}`}
              onClick={() => run(() => props.onExportSpaceZip(space))}
            >
              <ArrowDownToLine /> Export space
            </button>
            <div className="library-menu-divider" role="separator" />
            <button
              type="button"
              className="is-danger"
              data-testid={`space-card-delete-${space.id}`}
              onClick={() => run(() => props.onRequestDeleteSpace(space))}
            >
              <Trash2 /> Delete space
            </button>
          </>
        )}
      </ActionMenu>
    );
  }

  if (room === "diary") {
    return <DiaryRoom rooms={rooms} onNavigate={selectRoom} onExit={() => selectRoom("spaces")} />;
  }

  const indexCountLabel = query
    ? `${number.format(matching.length)} of ${number.format(spaces.length)}`
    : `${number.format(spaces.length)}`;

  return (
    <main
      className="spaces-library"
      data-testid="spaces-view"
      data-library-room={room}
      data-room={room}
      data-reader-open={room === "reading" && readerOpen}
      data-brain-open={room === "second-brain" && brainOpen}
    >
      {settingsOpen && (
        <SettingsPage
          {...props}
          enabledMods={enabledMods}
          modBusy={modBusy || (brainEnabled === null && !modError)}
          modError={modError}
          onToggleMod={toggleMod}
          roomName={
            room === "reading" ? "Reading Room" : room === "second-brain" ? "Second Brain" : "Spaces"
          }
          onBack={() => {
            setSettingsOpen(false);
            requestAnimationFrame(() => settingsButton.current?.focus());
          }}
        />
      )}

      <header hidden={settingsOpen} className="library-bar">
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
              ref={settingsButton}
              type="button"
              className="library-back"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={14} /> Settings
            </button>
            <ActionMenu
              label="Vault tools"
              trigger={
                <>
                  <Database size={13} /> Vault <ChevronDown size={11} />
                </>
              }
            >
              {run => (
                <>
                  <button
                    type="button"
                    onClick={() => run(props.onOpenVaultFolder)}
                    data-testid="spaces-open-vault-btn"
                  >
                    <FolderOpen /> Open vault folder
                  </button>
                  <button
                    type="button"
                    onClick={() => run(props.onBackupVault)}
                    data-testid="spaces-backup-vault-btn"
                  >
                    <Archive /> Back up vault
                  </button>
                  <button
                    type="button"
                    onClick={() => run(props.onRestoreVault)}
                    data-testid="spaces-restore-vault-btn"
                  >
                    <RotateCcw /> Restore backup
                  </button>
                </>
              )}
            </ActionMenu>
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
            <LibraryRoomSwitch rooms={rooms} room={room} onSelect={selectRoom} />
            {room === "spaces" && (
              <div
                className="library-masthead-info"
                inert={room !== "spaces"}
                aria-hidden={room !== "spaces"}
              >
                <p className="library-totals" aria-label="Library totals">
                  <span>
                    <b>{number.format(spaces.length)}</b> {spaces.length === 1 ? "space" : "spaces"}
                  </span>
                  <span>
                    <b>{number.format(folderCount)}</b> {folderCount === 1 ? "folder" : "folders"}
                  </span>
                  <span>
                    <b>{number.format(noteCount)}</b> {noteCount === 1 ? "note" : "notes"}
                  </span>
                </p>
                <button
                  type="button"
                  className="library-create"
                  onClick={props.onOpenCreateSpace}
                  data-testid="spaces-view-create-btn"
                >
                  <Plus size={15} /> New space
                </button>
              </div>
            )}
          </header>

          <div className="library-room-stage">
            {room === "spaces" && (
              <div
                className="library-layout library-room-pane is-spaces"
                data-active={room === "spaces"}
                inert={room !== "spaces"}
                aria-hidden={room !== "spaces"}
              >
                <section className="library-directory" aria-labelledby={directoryId}>
                  <div className="library-toolbar">
                    <div className="library-section-label">
                      <h2 id={directoryId}>Directory</h2>
                      <span className="library-section-count" aria-hidden="true">
                        {indexCountLabel}
                      </span>
                    </div>

                    <div className="library-controls">
                      <div className="library-filter">
                        <Search size={13} aria-hidden="true" />
                        <input
                          ref={searchRef}
                          type="search"
                          aria-label="Search spaces and folders"
                          placeholder="Filter spaces…"
                          data-testid="spaces-search"
                          value={search}
                          onChange={event => setSearch(event.target.value)}
                        />
                        {search && (
                          <button
                            type="button"
                            aria-label="Clear filter"
                            onClick={() => {
                              setSearch("");
                              searchRef.current?.focus();
                            }}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>

                      <label className="library-sort">
                        <span className="visually-hidden">Sort spaces</span>
                        <select
                          value={sort}
                          data-testid="spaces-sort"
                          onChange={event => chooseSort(event.target.value)}
                        >
                          <option value="name">Name A–Z</option>
                          <option value="recent">Recent</option>
                        </select>
                        <ChevronDown size={11} aria-hidden="true" />
                      </label>
                    </div>
                  </div>

                  {matching.length > 0 ? (
                    <div className="library-rows">
                      {matching.map(({ space, folders, noteCount: count, latest }, index) => {
                        const isCurrent = space.id === activeSpaceId;
                        const folderNames = folders.map(folder => folder.name);
                        const matchingFolders = query
                          ? folderNames.filter(name => fold(name).includes(query))
                          : [];
                        const shown = matchingFolders.length ? matchingFolders : folderNames;
                        const description = shown.length
                          ? shown.slice(0, 3).join(" · ") +
                            (shown.length > 3 ? ` · +${shown.length - 3}` : "")
                          : "No folders yet";
                        const relativeTime = latest ? formatRelativeTime(latest.updated_at) : "";

                        return (
                          <article
                            key={space.id}
                            className="library-row"
                            data-current={isCurrent}
                            data-testid={`space-card-${space.id}`}
                          >
                            <button
                              type="button"
                              className="library-open"
                              onClick={() => onOpenSpace(space.id)}
                              data-testid={`space-card-open-${space.id}`}
                              aria-label={`Open ${space.name}, ${folders.length} ${
                                folders.length === 1 ? "folder" : "folders"
                              }, ${count} ${count === 1 ? "note" : "notes"}`}
                            >
                              <span className="library-folio-index" aria-hidden="true">
                                {formatFolioIndex(index)}
                              </span>

                              <span className="library-space-identity">
                                {space.cover_url && (
                                  <span className="library-cover-frame" aria-hidden="true">
                                    <img
                                      src={space.cover_url}
                                      alt=""
                                      data-testid={`space-card-cover-${space.id}`}
                                    />
                                  </span>
                                )}

                                <span className="library-space-main">
                                  <span className="library-space-heading">
                                    <strong dir="auto">{space.name}</strong>
                                    {isCurrent && (
                                      <span className="library-active-badge">
                                        <span className="library-active-dot" aria-hidden="true" />
                                        Active
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    className="library-space-folders"
                                    dir="auto"
                                    title={folderNames.join(" · ")}
                                  >
                                    {description}
                                  </span>
                                </span>
                              </span>

                              <span className="library-space-stats">
                                <span className="library-count">
                                  <b>{number.format(count)}</b> {count === 1 ? "note" : "notes"}
                                </span>
                                <span
                                  className="library-edit-time"
                                  title={
                                    latest
                                      ? new Date(latest.updated_at).toLocaleString()
                                      : "No edited notes"
                                  }
                                >
                                  {relativeTime || "Unedited"}
                                </span>
                              </span>
                            </button>

                            <div className="library-row-actions">
                              <button
                                type="button"
                                className="library-quick-action"
                                aria-label={`Rename ${space.name}`}
                                title={`Rename ${space.name}`}
                                onClick={() => props.onOpenRenameSpace(space)}
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="library-quick-action is-danger"
                                aria-label={`Delete ${space.name}`}
                                title={`Delete ${space.name}`}
                                onClick={() => props.onRequestDeleteSpace(space)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                              {management(space)}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : query ? (
                    <div className="library-empty" data-testid="spaces-no-matches">
                      <span className="library-empty-index" aria-hidden="true">00</span>
                      <div className="library-empty-body">
                        <h3>No matching spaces</h3>
                        <p>No space or folder matched &ldquo;{search.trim()}&rdquo;.</p>
                        <button
                          type="button"
                          className="library-empty-reset"
                          onClick={() => {
                            setSearch("");
                            searchRef.current?.focus();
                          }}
                        >
                          Clear filter
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="library-empty is-blank-slate" data-testid="spaces-no-matches">
                      <span className="library-empty-index" aria-hidden="true">01</span>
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

                <aside className="library-recent" aria-label="Recent notes" data-testid="spaces-recent">
                  <div className="library-recent-heading">
                    <div className="library-section-label">
                      <h2>Recent notes</h2>
                      {recent.length > 0 && (
                        <span className="library-section-count" aria-hidden="true">
                          {formatFolioIndex(recent.length - 1)}
                        </span>
                      )}
                    </div>
                    {props.activeFolder?.space_id === activeSpaceId && (
                      <button
                        className="library-new-note"
                        type="button"
                        title={"New note in " + props.activeFolder.name}
                        aria-label={"New note in " + props.activeFolder.name}
                        data-testid="spaces-new-note"
                        onClick={props.onCreateNote}
                      >
                        <Plus size={13} /> New note
                      </button>
                    )}
                  </div>

                  {recent.length > 0 ? (
                    <ol className="library-note-list">
                      {recent.map((note, index) => {
                        const excerpt = index === 0 ? previewExcerpt(note) : "";
                        return (
                          <li key={note.id}>
                            <button
                              type="button"
                              className="library-note"
                              onClick={() => onOpenNote(note)}
                              data-testid={`spaces-note-${note.id}`}
                            >
                              <span className="library-note-meta">
                                <span className="library-note-path" dir="auto">
                                  {[note.space_name, note.folder_name].filter(Boolean).join(" / ")}
                                </span>
                                <time dateTime={note.updated_at}>
                                  {formatRelativeTime(note.updated_at)}
                                </time>
                              </span>
                              <span className="library-note-title" dir="auto">
                                <span>{note.title || "Untitled note"}</span>
                                <ArrowUpRight size={14} aria-hidden="true" />
                              </span>
                              {excerpt && (
                                <span className="library-excerpt" dir="auto">
                                  {excerpt}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <div className="library-recent-empty">
                      <h3>No recent notes</h3>
                      <p>Notes across your spaces surface here as you write.</p>
                    </div>
                  )}
                </aside>
              </div>
            )}

            {room === "reading" && (
              <div
                className="library-room-pane is-reading"
                data-active={room === "reading"}
                inert={room !== "reading"}
                aria-hidden={room !== "reading"}
              >
                <ReadingRoom active={room === "reading"} onReaderOpenChange={setReaderOpen} />
              </div>
            )}

            {brainEnabled && room === "second-brain" && (
              <div
                className="library-room-pane is-second-brain"
                data-active={room === "second-brain"}
                inert={room !== "second-brain"}
                aria-hidden={room !== "second-brain"}
              >
                <SecondBrainRoom active={room === "second-brain"} onBrainOpenChange={setBrainOpen} />
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
