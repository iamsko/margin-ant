// What the person is looking at right now, shared with the Sidekick's AI tab.
// The book reader reports the open page; the note's words are read straight from the editor.

export type BookContext = {
  title: string;
  /** Chapter or page name. */
  place: string;
  /** The words on the open page, read when asked. */
  readText: () => string;
  /** Words selected on the page (kept after the selection is lost to a click elsewhere). */
  selection: string;
};

let book: BookContext | null = null;
const subs = new Set<() => void>();

export const getBookContext = () => book;
export function setBookContext(next: BookContext | null) {
  book = next;
  subs.forEach(f => f());
}
export function subscribeBookContext(f: () => void) {
  subs.add(f);
  return () => { subs.delete(f); };
}

/** Sent to open a book on the Books shelf by its id. */
export const OPEN_BOOK = "marginant:open-book";

// The asked-for book waits here until a shelf that has it opens it, so a shelf still
// loading (or still reading its list of books) does not miss the request.
let pendingBook: string | null = null;
/** Asks the Books shelf to open a book, now or as soon as one is ready. */
export function requestOpenBook(id: string) {
  pendingBook = id;
  window.dispatchEvent(new CustomEvent(OPEN_BOOK, { detail: id }));
}
/** The book waiting to be opened, if any. */
export const pendingBookId = () => pendingBook;
/** Called by the shelf that opened it. */
export function clearPendingBook(id: string) {
  if (pendingBook === id) pendingBook = null;
}
