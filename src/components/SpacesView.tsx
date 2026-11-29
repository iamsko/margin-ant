import { useCoversPaused } from "../lib/coverMotion";
import { SpacesGrid, type SpaceActions } from "./SpacesGrid";
import { flushSync } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, Search, Settings, X } from "lucide-react";
import type { Folder, Space, SpaceStack, ThemeMode } from "../types";
import { DiaryRoom } from "../diary/DiaryRoom";
import { ReadingRoom } from "../reading/ReadingRoom";
import { SecondBrainRoom } from "../second-brain/SecondBrainRoom";
import { LibraryRoomSwitch, ROOM_ORDER, ROOM_PREFERENCE, type LibraryRoom } from "./LibraryRoomSwitch";
import "../styles/spaces.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SettingsPage, type RoomMod } from "./SettingsPage";

interface SpacesViewProps extends SpaceActions {
  spaces: Space[];
  stacks: SpaceStack[];
  allFolders: Folder[];
  activeSpaceId: string | null;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  onBackToNotes: () => void;
  onOpenVaultFolder: () => void;
  onBackupVault: () => void;
  onRestoreVault: () => void;
}

const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase();
/** The search box appears once there are more squares than a glance can take in. */
const SEARCH_FROM = 9;

export function SpacesView(props: SpacesViewProps) {
  const { spaces, allFolders, activeSpaceId } = props;
  const coversPaused = useCoversPaused();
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

  const searchable = spaces.length >= SEARCH_FROM;
  const query = searchable ? fold(search.trim()) : "";
  const matches = query
    ? spaces.filter(space =>
        fold(space.name).includes(query) ||
        allFolders.some(folder => folder.space_id === space.id && fold(folder.name).includes(query))
      )
    : null;

  if (room === "diary") {
    return <DiaryRoom rooms={rooms} onNavigate={selectRoom} onExit={() => selectRoom("spaces")} />;
  }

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
            {room === "spaces" && searchable && (
              <div className="library-filter">
                <Search size={14} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label="Search spaces and folders"
                  placeholder="Find a space…"
                  data-testid="spaces-search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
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
                <section aria-label="Your spaces">
                  {spaces.length > 0 && (matches === null || matches.length > 0) ? (
                    <SpacesGrid
                      {...props}
                      folders={allFolders}
                      matches={matches}
                      playing={!coversPaused}
                    />
                  ) : query ? (
                    <div className="library-empty" data-testid="spaces-no-matches">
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
                          Clear search
                        </button>
                      </div>
                    </div>
                  ) : (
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
