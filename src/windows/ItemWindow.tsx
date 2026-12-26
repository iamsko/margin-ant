// What a note's, a book's or a room's own window shows: just that one thing, full size,
// with the window buttons in the corner. Opened from the main window (see itemWindows.ts).
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { NoteEditor } from "../components/NoteEditor";
import { getNote, listAllFolders, listAllNotes, listSpaces, updateNote } from "../lib/api";
import { applyTheme, savedTheme, themeFrom } from "../lib/themes";
import { listBooks, type Book } from "../reading/books";
import { ROOM_NAMES, type LibraryRoom } from "../components/libraryRooms";
import { ModRoom } from "../mods/ModRoom";
import { modById } from "../mods/registry";
import { updateWindowTitle } from "./WindowPicker";
import type { EditorMode, Note, NoteSummary } from "../types";
import "../styles/item-window.css";

const BookReader = lazy(() => import("../reading/BookReader").then(m => ({ default: m.BookReader })));

export type ItemWindowKind = "note" | "book" | "room";

/** Names the window this note, book or room has to itself (never the main window). */
function nameWindow(title: string) {
  document.title = title;
  if (isTauri()) void getCurrentWindow().setTitle(title).catch(() => undefined);
}

function Problem({ text, own = false }: { text: string; own?: boolean }) {
  return <div className="item-window-empty" role="alert"><p>{text}</p>
    {own && <button type="button" onClick={() => void getCurrentWindow().close()}>Close this window</button>}</div>;
}

const loading = <div className="item-window-empty" role="status">Opening…</div>;

export function NoteWindow({ id, own = false }: { id: string; own?: boolean }) {
  const [note, setNote] = useState<Note | null>(null);
  const [allNotes, setAllNotes] = useState<NoteSummary[]>([]);
  const [where, setWhere] = useState({ space: "", folder: "" });
  const [mode, setMode] = useState<EditorMode>("rich");
  const [focus, setFocus] = useState(false);
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const n = await getNote(id);
        if (!live) return;
        setNote(n);
        if (!own) updateWindowTitle(id,n.title);
        if (own) nameWindow(n.title || "Untitled");
        const [notes, folders, spaces] = await Promise.all([listAllNotes(), listAllFolders(), listSpaces()]);
        if (!live) return;
        setAllNotes(notes);
        const folder = folders.find(f => f.id === n.folder_id);
        setWhere({ folder: folder?.name ?? "", space: spaces.find(s => s.id === folder?.space_id)?.name ?? "" });
      } catch (err) {
        if (live) setProblem(err instanceof Error ? err.message : "This note could not be opened. It may have been deleted.");
      }
    })();
    return () => { live = false; };
  }, [id, own]);

  const save = useCallback(async (noteId: string, payload: Parameters<typeof updateNote>[1]) => {
    const updated = await updateNote(noteId, payload);
    setNote(prev => (prev && prev.id === updated.id ? updated : prev));
    if (!own) updateWindowTitle(noteId,updated.title);
    if (own && updated.title) nameWindow(updated.title);
  }, [own]);

  if (problem) return <Problem text={problem} own={own} />;
  if (!note) return loading;
  return <div className="item-window item-window-note">
    <NoteEditor note={note} spaceName={where.space} folderName={where.folder} allNotes={allNotes}
      editorMode={mode} focusMode={focus} canCreateNote={false}
      onSetEditorMode={setMode} onToggleFocusMode={() => setFocus(v => !v)}
      onSaveNote={save} onCreateNote={() => undefined} onPrintNote={() => window.print()}
      onOpenLinkPreview={(url) => window.open(url, "_blank", "noopener")} onError={setError} />
    {error && <div className="item-window-toast" role="alert" onClick={() => setError("")}>{error}</div>}
  </div>;
}

export function BookWindow({ id, own = false, onClose }: { id: string; own?: boolean; onClose?: () => void }) {
  const [book, setBook] = useState<Book | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    listBooks().then(all => {
      if (!live) return;
      const b = all.find(x => x.id === id);
      if (!b) { setProblem("This book is no longer on your shelf."); return; }
      setBook(b);
      if (own) nameWindow(b.title);
    }).catch(() => { if (live) setProblem("This book could not be opened."); });
    return () => { live = false; };
  }, [id, own]);
  if (problem) return <Problem text={problem} own={own} />;
  if (!book) return loading;
  return <div className="item-window item-window-book">
    <Suspense fallback={loading}><BookReader book={book} onClose={() => { if (own) void getCurrentWindow().close(); else onClose?.(); }} /></Suspense>
  </div>;
}

export function RoomWindow({ room, own = false }: { room: LibraryRoom; own?: boolean }) {
  useEffect(() => { if (own) nameWindow(ROOM_NAMES[room]); }, [room, own]);
  const rooms = [room] as const;
  const stay = () => undefined;
  const body = modById(room) ? <ModRoom key={room} id={room} rooms={rooms} onNavigate={stay} fallback={loading} /> : null;
  if (!body) return <Problem text="This room cannot be shown here." own={own} />;
  return <div className="item-window item-window-room">{body}</div>;
}

export function ItemWindow({ kind, id }: { kind: ItemWindowKind; id: string }) {
  // Same theme as the main window: it is saved in this app's shared storage.
  useEffect(() => { applyTheme(document.documentElement, themeFrom(savedTheme() ?? undefined)); }, []);
  if (kind === "note") return <NoteWindow id={id} own />;
  if (kind === "book") return <BookWindow id={id} own />;
  return <RoomWindow room={id as LibraryRoom} own />;
}
