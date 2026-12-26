import { useEffect, useState, useSyncExternalStore } from "react";
import {
  BookOpen,
  Check,
  FileText,
  PanelsTopLeft,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { ROOM_NAMES, ROOM_ORDER, readEnabledRooms, type LibraryRoom } from "../components/libraryRooms";
import { MODS } from "../mods/registry";
import { listAllNotes } from "../lib/api";
import { listBooks } from "../reading/books";
import { type Choice } from "./desk";

export const keyOf = (c: Choice) => (c ? c.kind + ":" + c.id : "");
const icons: Record<string, LucideIcon> = { spaces: PanelsTopLeft, ...Object.fromEntries(MODS.map(m => [m.id, m.icon])) };
export function WindowIcon({ choice, size = 15 }: { choice: Choice; size?: number }) {
  const Icon = !choice
    ? PanelsTopLeft
    : choice.kind === "book"
      ? BookOpen
      : choice.kind === "note"
        ? FileText
        : (icons[choice.id as LibraryRoom] ?? PanelsTopLeft);
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}

type Entry = { choice: NonNullable<Choice>; title: string; detail?: string };
const listeners = new Set<() => void>();
let items: Entry[] = [];
let loading: Promise<void> | null = null;
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const read = () => items;
export function updateWindowTitle(id: string, title: string) {
  const note = items.find((i) => i.choice.kind === "note" && i.choice.id === id);
  if (!note || note.title === title) return;
  items = items.map((i) => (i === note ? { ...i, title: title || "Untitled" } : i));
  listeners.forEach((f) => f());
}
export function refreshItems() {
  if (!loading)
    loading = Promise.all([
      listAllNotes().catch(() => []),
      isTauri() ? listBooks().catch(() => []) : Promise.resolve([]),
    ])
      .then(([notes, books]) => {
        items = [
          ...[...notes]
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
            .map((n): Entry => ({
              choice: { kind: "note", id: n.id },
              title: n.title || "Untitled",
              detail: n.space_name || "Note",
            })),
          ...books.map((b): Entry => ({ choice: { kind: "book", id: b.id }, title: b.title, detail: "Book" })),
        ];
        listeners.forEach((f) => f());
      })
      .finally(() => {
        loading = null;
      });
  return loading;
}
export function useWindowTitle(c: Choice) {
  const entries = useSyncExternalStore(subscribe, read);
  if (!c) return "New window";
  if (c.kind === "room") return ROOM_NAMES[c.id as LibraryRoom] || "Room";
  return entries.find((i) => keyOf(i.choice) === keyOf(c))?.title ?? (c.kind === "book" ? "Book" : "Note");
}

export function WindowPicker({
  choice,
  pick,
  cancel,
}: {
  choice: Choice;
  pick: (item: Choice) => void;
  cancel: () => void;
}) {
  const entries = useSyncExternalStore(subscribe, read);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "note" | "book">("all");
  const [limit, setLimit] = useState(30);
  useEffect(() => {
    void refreshItems();
  }, []);
  const enabled = readEnabledRooms();
  const match = (name: string) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const rooms = ROOM_ORDER.filter((r) => r !== "spaces" && enabled[r] && match(ROOM_NAMES[r]));
  const found = entries.filter(
    (i) => (tab === "all" || i.choice.kind === tab) && match(i.title + " " + (i.detail ?? "")),
  );
  const showRooms = tab === "all" && rooms.length > 0;
  return (
    <div
      className={"desk-picker scroller" + (choice ? " is-overlay" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
    >
      <div className="desk-pick-inner">
        <div className="desk-pick-heading">
          <strong>{choice ? "Switch to" : "Open in this window"}</strong>
          {choice && (
            <button className="desk-btn" onClick={cancel} aria-label="Cancel">
              <X size={15} />
            </button>
          )}
        </div>
        <label className="desk-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search rooms, notes and books"
            aria-label="Search rooms, notes and books"
            value={query}
            autoFocus={!!choice}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(30);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                if (showRooms) pick({ kind: "room", id: rooms[0] });
                else if (found.length) pick(found[0].choice);
              }
            }}
          />
        </label>
        {entries.length > 0 && (
          <div className="desk-filters">
            {(["all", "note", "book"] as const).map(
              (t) =>
                (t === "all" || entries.some((i) => i.choice.kind === t)) && (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => {
                      setTab(t);
                      setLimit(30);
                    }}
                  >
                    {t === "all" ? "All" : t === "note" ? "Notes" : "Books"}
                  </button>
                ),
            )}
          </div>
        )}
        {showRooms && (
          <div className="desk-rooms">
            {rooms.map((id) => {
              const c: Choice = { kind: "room", id };
              return (
                <button
                  key={id}
                  data-testid={"desk-room-" + id}
                  aria-pressed={keyOf(c) === keyOf(choice)}
                  onClick={() => pick(c)}
                >
                  <WindowIcon choice={c} size={18} />
                  <span>{ROOM_NAMES[id]}</span>
                </button>
              );
            })}
          </div>
        )}
        {found.length > 0 && (
          <div className="desk-files">
            {found.slice(0, limit).map((i) => (
              <button
                key={keyOf(i.choice)}
                onClick={() => pick(i.choice)}
                data-testid={"desk-" + i.choice.kind + "-" + i.choice.id}
              >
                <WindowIcon choice={i.choice} />
                <span>{i.title}</span>
                {keyOf(i.choice) === keyOf(choice) ? <Check size={14} /> : <small>{i.detail}</small>}
              </button>
            ))}
            {found.length > limit && <button onClick={() => setLimit((v) => v + 50)}>Show more</button>}
          </div>
        )}
        {!showRooms && !found.length && (
          <p className="desk-no-match">{query ? "No matches" : "No items available"}</p>
        )}
      </div>
    </div>
  );
}
