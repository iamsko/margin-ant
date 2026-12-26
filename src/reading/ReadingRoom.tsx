import { usePaneKeys } from "../windows/paneScope";
import { AppSelect } from "../components/AppSelect";
import { OPEN_BOOK, clearPendingBook, pendingBookId } from "../agent/liveContext";
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppWindow, ArrowRight, BookOpen, BookPlus, LibraryBig, Pencil, Search, Star, Upload, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { openItemWindow } from "../windows/itemWindows";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { BookDetailsDialog } from "./BookDetailsDialog";
import { BookCover } from "./BookCover";
import { importBook, listBooks, saveBookProgress, type Book } from "./books";
import "./shelf.css";
import "./epub-cover.css";

const BookReader = lazy(() => import("./BookReader").then(module => ({ default: module.BookReader })));
const BOOKS_CHANGED = "folio:reading-shelf-changed";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const formats = ["pdf", "epub", "txt", "md", "markdown", "html", "htm", "docx"];
const basename = (path: string) => path.split(/[\\/]/).pop() || path;
const reason = (e: unknown) => e instanceof Error ? e.message : String(e);
const percentage = (book: Book) => Math.max(0, Math.min(100, Math.round(book.progress * 100)));
const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase();

function ReadingStatus({ book }: { book: Book }) {
  const p = percentage(book);
  if (!book.lastOpenedAt && !book.progress) return <span className="shelf-unread">Unread</span>;
  return <span className="shelf-progress">
    <span className="shelf-progress-track" aria-hidden="true"><i style={{ width: p + "%" }} /></span>
    <span>{p >= 100 ? "Finished" : p + "% read"}</span>
  </span>;
}

interface Props { active?: boolean; onReaderOpenChange?: (open: boolean) => void; onExcerpt?: (clip: { title: string; text: string }) => void }
interface ImportFailure { path: string; message: string }

export function ReadingRoom({ active = true, onReaderOpenChange, onExcerpt }: Props) {
  const ownsKeys = usePaneKeys();
  const instance = useId();
  const shelf = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const listRequest = useRef(0);
  const pickerOpen = useRef(false);
  const opening = useRef(false);
  const consuming = useRef(false);
  const queue = useRef<string[]>([]);
  const queued = useRef(new Set<string>());
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savedDetails, setSavedDetails] = useState<Book | null>(null);
  const [processing, setProcessing] = useState("");
  const [failures, setFailures] = useState<ImportFailure[]>([]);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("added");
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<Book | null>(null);
  const [reader, setReader] = useState<Book | null>(null);
  const [openingId, setOpeningId] = useState("");
  const publish = useCallback(() => window.dispatchEvent(new CustomEvent(BOOKS_CHANGED, { detail: instance })), [instance]);
  const readerToggle = useRef(onReaderOpenChange);
  readerToggle.current = onReaderOpenChange;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!savedDetails) return;
    const timer = window.setTimeout(() => setSavedDetails(null), 5000);
    return () => window.clearTimeout(timer);
  }, [savedDetails]);

  const refresh = useCallback(async () => {
    const request = ++listRequest.current;
    setLoadError("");
    try {
      const rows = await listBooks();
      if (mounted.current && request === listRequest.current) setBooks(rows);
    } catch (err) {
      if (mounted.current && request === listRequest.current) setLoadError(reason(err));
    } finally {
      if (mounted.current && request === listRequest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const changed = (e: Event) => { if ((e as CustomEvent).detail !== instance) void refresh(); };
    window.addEventListener(BOOKS_CHANGED, changed);
    return () => {
      mounted.current = false;
      ++listRequest.current;
      window.removeEventListener(BOOKS_CHANGED, changed);
      readerToggle.current?.(false);
    };
  }, [refresh, instance]);

  const runImports = useCallback(async (paths: string[]) => {
    for (const path of paths) {
      if (!path || queued.current.has(path)) continue;
      queue.current.push(path);
      queued.current.add(path);
    }
    if (consuming.current || !queue.current.length) return;
    consuming.current = true;
    let successes = 0;
    if (mounted.current) { setError(""); setNotice(""); }
    try {
      while (queue.current.length) {
        const path = queue.current.shift()!;
        if (mounted.current) setProcessing(basename(path));
        try {
          const book = await importBook(path);
          successes++;
          if (mounted.current) {
            setBooks(prev => [book, ...prev.filter(item => item.id !== book.id)]);
            setFailures(prev => prev.filter(f => f.path !== path));
          }
          publish();
        } catch (cause) {
          if (mounted.current) setFailures(prev => [...prev.filter(f => f.path !== path), { path, message: reason(cause) }]);
        } finally {
          queued.current.delete(path);
        }
      }
    } finally {
      consuming.current = false;
      if (mounted.current) {
        setProcessing("");
        if (successes) {
          setNotice(successes === 1 ? "Imported 1 book." : "Imported " + successes + " books.");
          void refresh();
        }
      }
    }
  }, [publish, refresh]);

  const shelfActive = active && !reader && !editing && !openingId;
  useEffect(() => {
    if (!shelfActive) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    async function subscribe() {
      try {
        const detach = await getCurrentWebview().onDragDropEvent(({ payload }) => {
          if (disposed || !shelf.current?.isConnected || shelf.current.closest('[inert], [aria-hidden="true"]')) return;
          if (payload.type !== "leave") {
            const { x, y } = payload.position;
            if (document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)?.closest(".document-room")) {
              setDragging(false);
              return;
            }
          }
          if (payload.type === "enter" || payload.type === "over") {
            setDragging(true);
          } else {
            setDragging(false);
            if (payload.type === "drop") void runImports(payload.paths);
          }
        });
        if (disposed) detach();
        else unlisten = detach;
      } catch {
        // File selection remains available when the host lacks native drop events.
      }
    }
    void subscribe();
    const searchKey = (event: KeyboardEvent) => {
      if (!ownsKeys(event)) return;
      if (event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey
        || document.querySelector("dialog[open]") || !searchInput.current) return;
      event.preventDefault(); event.stopPropagation();
      searchInput.current.focus(); searchInput.current.select();
    };
    window.addEventListener("keydown", searchKey, true);
    return () => { disposed = true; unlisten?.(); setDragging(false); window.removeEventListener("keydown", searchKey, true); };
  }, [shelfActive, runImports]);

  async function chooseFiles() {
    if (pickerOpen.current) return;
    pickerOpen.current = true;
    setError("");
    try {
      const selected = await open({ multiple: true, directory: false, title: "Import books",
        filters: [{ name: "Books and documents", extensions: formats }] });
      if (selected) await runImports(Array.isArray(selected) ? selected : [selected]);
    } catch (cause) {
      if (mounted.current) setError(reason(cause));
    } finally { pickerOpen.current = false; }
  }

  // The Sidekick's AI can point to a book; this opens it.
  const booksNow = useRef(books);
  booksNow.current = books;
  const openNow = useRef<(b: Book) => void>(() => {});
  openNow.current = (b) => { void openBook(b); };
  // A request can arrive before this shelf loaded or listed its books; it is kept until then.
  const openPending = useCallback(() => {
    const id = pendingBookId();
    const b = id ? booksNow.current.find(x => x.id === id) : undefined;
    if (!id || !b) return;
    clearPendingBook(id);
    openNow.current(b);
  }, []);
  useEffect(() => {
    window.addEventListener(OPEN_BOOK, openPending);
    return () => window.removeEventListener(OPEN_BOOK, openPending);
  }, [openPending]);
  useEffect(() => { openPending(); }, [books, openPending]);

  async function openBook(book: Book) {
    if (opening.current) return;
    opening.current = true;
    setOpeningId(book.id); setError("");
    try {
      await saveBookProgress(book.id, book.position, book.progress);
      if (mounted.current) {
        setReader(book);
        readerToggle.current?.(true);
      }
    } catch (cause) {
      if (mounted.current) setError(reason(cause));
    } finally {
      opening.current = false;
      if (mounted.current) setOpeningId("");
    }
  }
  function closeBook() {
    const id = reader?.id;
    setReader(null);
    readerToggle.current?.(false);
    void refresh();
    requestAnimationFrame(() => {
      const button = Array.from(shelf.current?.querySelectorAll<HTMLElement>("[data-shelf-open]") || [])
        .find(el => el.dataset.shelfOpen === id);
      button?.focus({ preventScroll: true });
    });
  }

  const query = fold(filter.trim());
  const visible = useMemo(() => books.filter(book => !query ||
    [book.title, book.author, book.description, book.fileName, book.format].some(s => fold(s).includes(query)))
    .sort((a, b) => {
      if (sort === "rating") return b.rating - a.rating || collator.compare(a.title, b.title);
      if (sort === "title") return collator.compare(a.title, b.title);
      if (sort === "author") return collator.compare(a.author || "\uffff", b.author || "\uffff") || collator.compare(a.title, b.title);
      const first = sort === "opened" ? a.lastOpenedAt || "" : a.createdAt;
      const second = sort === "opened" ? b.lastOpenedAt || "" : b.createdAt;
      return second.localeCompare(first) || collator.compare(a.title, b.title);
    }), [books, query, sort]);
  const recent = useMemo(() => books.filter(b => b.lastOpenedAt && b.progress < 1)
    .sort((a, b) => b.lastOpenedAt!.localeCompare(a.lastOpenedAt!))[0], [books]);

  if (reader) return <Suspense fallback={<div className="shelf-reader-loading" role="status">Opening {reader.title}…</div>}>
    <BookReader key={reader.id} book={reader} onClose={closeBook} onExcerpt={onExcerpt} />
  </Suspense>;

  const importButton = <button type="button" className="library-create" onClick={() => void chooseFiles()} data-testid="reading-import">
    <BookPlus size={16} aria-hidden="true" />Import books
  </button>;

  return <section ref={shelf} className="reading-shelf" data-testid="reading-room" aria-label="Bookshelf">
    {savedDetails && <div className="shelf-save-toast" role="status" data-testid="reading-saved-notice">
      <span>Saved details for <b dir="auto">{savedDetails.title}</b>.</span>
      <button type="button" aria-label="Dismiss save confirmation" onClick={() => setSavedDetails(null)}><X size={14} /></button>
    </div>}
    {dragging && <div className="shelf-drop" role="status"><Upload size={25} />Drop books to import</div>}
    <div className="shelf-notices" aria-live="polite">
      {processing ? <p role="status">Importing {processing}…</p> : notice && <p>{notice}
        <button type="button" aria-label="Dismiss import notice" onClick={() => setNotice("")}><X size={13} /></button></p>}
    </div>
    {error && <div role="alert" className="shelf-error">{error} <button onClick={() => setError("")}>Dismiss</button></div>}
    {loadError && <div role="alert" className="shelf-error">Couldn’t load your books. {loadError} <button onClick={() => void refresh()}>Retry</button></div>}
    {!!failures.length && <div className="shelf-import-errors" role="alert">
      <div><strong>{failures.length === 1 ? "One file couldn’t be imported." : failures.length + " files couldn’t be imported."}</strong>
        <button type="button" aria-label="Dismiss import errors" onClick={() => setFailures([])}><X size={14} /></button></div>
      <ul>{failures.map(f => <li key={f.path}><b>{basename(f.path)}</b> · {f.message}</li>)}</ul>
      <button type="button" disabled={!!processing} data-testid="reading-retry-imports"
        onClick={() => void runImports(failures.map(f => f.path))}>Retry failed files</button>
    </div>}
    {loading ? <p className="shelf-loading" role="status">Loading books…</p> : !books.length && !loadError ? <div className="shelf-empty" data-testid="reading-empty">
      <div className="shelf-empty-art" aria-hidden="true"><i /><i /><i /><i /><i /></div>
      <h2>Your bookshelf</h2>
      <p>Import books or drop files here to start reading.</p>{importButton}
      <small>PDF, EPUB, Word (.docx), text, Markdown, and HTML</small>
    </div> : <>
      {recent && !query && <section className="shelf-resume" aria-label="Continue reading">
        <BookCover book={recent} />
        <div className="shelf-resume-copy"><span className="shelf-kicker"><BookOpen size={13} />Continue reading</span>
          <h2 dir="auto">{recent.title}</h2>
          {recent.author && <p dir="auto">{recent.author}</p>}<ReadingStatus book={recent} />
        </div>
        <button type="button" className="shelf-resume-btn" onClick={() => void openBook(recent)} disabled={!!openingId}
          data-testid={"reading-continue-" + recent.id}>Resume <ArrowRight size={15} /></button>
      </section>}
      <header className="shelf-header">
        <div><h2>Bookshelf</h2><span className="shelf-total">{books.length} {books.length === 1 ? "book" : "books"}</span></div>
        {importButton}
      </header>
      <div className="shelf-filters">
        <div className="library-search"><Search size={15} aria-hidden="true" />
          <input ref={searchInput} type="search" value={filter} aria-label="Search books" data-testid="reading-search"
            placeholder="Find a book or author" onChange={e => setFilter(e.target.value)} />
          {filter && <button type="button" aria-label="Clear book search" onClick={() => { setFilter(""); searchInput.current?.focus(); }}><X size={14} /></button>}
        </div>
        <div className="library-sort"><AppSelect aria-label="Sort books" data-testid="reading-sort" value={sort} onChange={event => setSort(event.target.value)}><option value="added">Recently added</option><option value="opened">Recently opened</option><option value="rating">Highest rated</option><option value="title">Title A-Z</option><option value="author">Author A-Z</option></AppSelect></div>
      </div>
      {visible.length ? <ul className="shelf-grid">{visible.map(book => <li key={book.id} className="shelf-row" data-testid={"reading-book-" + book.id}>
        <button type="button" className="shelf-book" disabled={!!openingId} data-testid={"reading-open-" + book.id} data-shelf-open={book.id}
          aria-label={"Open " + book.title} onClick={() => void openBook(book)}>
          <BookCover book={book} /><span className="shelf-book-info">
            <span className="shelf-format">{book.format.toUpperCase()}{book.rating > 0 && <span className="shelf-rating" aria-label={book.rating + " out of 5 stars"}><Star size={11} />{book.rating}</span>}</span>
            <strong dir="auto">{book.title}</strong>
            {book.author && <span dir="auto" className="shelf-author">{book.author}</span>}
            {book.description && <span dir="auto" className="shelf-description">{book.description}</span>}
            <ReadingStatus book={book} />
          </span>
        </button>
        <button type="button" title="Edit book details" aria-label={"Edit details for " + book.title} data-testid={"reading-edit-" + book.id}
          className="shelf-edit" onClick={() => setEditing(book)}><Pencil size={14} /></button>
        {isTauri() && <button type="button" title="Open in a new window" aria-label={"Open " + book.title + " in a new window"} data-testid={"reading-window-" + book.id}
          className="shelf-edit shelf-window" onClick={() => void openItemWindow("book", book.id, book.title)}><AppWindow size={14} /></button>}
      </li>)}</ul> : query && <div className="shelf-no-results"><LibraryBig size={22} /><h3>No matching books</h3><p>Try another title, author, or file name.</p></div>}
    </>}
    {editing && <BookDetailsDialog key={editing.id} book={editing} onClose={() => setEditing(null)}
      onSave={saved => {
        setBooks(prev => prev.map(b => b.id === saved.id ? saved : b));
        setEditing(null); setSavedDetails(saved); publish(); void refresh();
      }}
      onDelete={() => { setBooks(prev => prev.filter(b => b.id !== editing.id)); setEditing(null); publish(); void refresh(); }} />}
  </section>;
}
