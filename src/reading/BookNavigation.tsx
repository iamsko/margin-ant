import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, Search, X } from "lucide-react";
import type { Book, BookMark } from "./books";
import { BookCover } from "./BookCover";
import { BookmarkIndex } from "./BookmarkIndex";
import { ContentsIndex } from "./ContentsIndex";
import { HighlightIndex } from "./HighlightIndex";

const tabs = ["contents", "bookmarks", "highlights"] as const;
export type NavigationTab = typeof tabs[number];
const labels = { contents: "Contents", bookmarks: "Bookmarks", highlights: "Highlights" };
const colors = ["amber", "mint", "rose"];

interface Props {
  panel: NavigationTab;
  book: Book;
  titles: string[];
  section: number;
  bookmarks: BookMark[];
  highlights: BookMark[];
  currentId?: string;
  status: "loading" | "ready" | "error";
  error: string;
  busy: boolean;
  color: string;
  removed: BookMark | null;
  onPanelChange: (panel: NavigationTab) => void;
  onClose: () => void;
  onChapter: (section: number) => void;
  onJump: (mark: BookMark) => void;
  onRemove: (mark: BookMark) => void;
  onUndo: () => void;
  onRetry: () => void;
  onColor: (color: string) => void;
}

export function BookNavigation({ panel, book, titles, section, bookmarks, highlights, currentId, status,
  error, busy, color, removed, onPanelChange, onClose, onChapter, onJump, onRemove, onUndo, onRetry, onColor }: Props) {
  const [queries, setQueries] = useState({ contents: "", bookmarks: "", highlights: "" });
  const tabBar = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const query = queries[panel];
  const isPdf = book.format === "pdf";
  const count = panel === "contents" ? titles.length : panel === "bookmarks" ? bookmarks.length : highlights.length;
  const hint = panel === "contents" ? (isPdf ? "Find a page" : "Find a chapter")
    : panel === "bookmarks" ? "Find a bookmark" : "Find a highlight";
  const savedProps = { isPdf, titles, query, onJump, onRemove, disabled: busy };
  const canUndo = removed && ((panel === "bookmarks" && removed.kind === "bookmark") ||
    (panel === "highlights" && removed.kind === "highlight"));

  useLayoutEffect(() => {
    tabBar.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  }, [panel]);

  function updateQuery(value: string) {
    setQueries(old => ({ ...old, [panel]: value }));
  }
  function switchWithKeys(event: KeyboardEvent, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    onPanelChange(tabs[next]);
  }

  return <aside id="reader-navigation" className={`reader-side book-index is-${panel}`} aria-label="Book navigation"
    onKeyDown={event => {
      if (search.current && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && !event.altKey && !event.shiftKey) {
        event.preventDefault(); search.current.focus(); search.current.select();
      }
    }}>
    <header className="book-index-header">
      <div className="book-index-cover"><BookCover book={book}/></div>
      <div className="book-index-identity">
        <h2 dir="auto" title={book.title}>{book.title}</h2>
        {book.author && <p dir="auto" title={book.author}>{book.author}</p>}
      </div>
      <button className="book-index-close" type="button" title="Close navigation" aria-label="Close panel" onClick={onClose}><X size={18}/></button>
    </header>
    <div className="reader-side-tabs" role="tablist" ref={tabBar} aria-label="Book navigation">
      {tabs.map((tab, index) => {
        const total = tab === "bookmarks" ? bookmarks.length : tab === "highlights" ? highlights.length : 0;
        return <button type="button" key={tab} role="tab" id={`reader-tab-${tab}`} data-testid={`reader-tab-${tab}`}
          aria-label={labels[tab]} aria-selected={panel === tab} aria-controls={`reader-list-${tab}`} tabIndex={panel === tab ? 0 : -1}
          onClick={() => onPanelChange(tab)} onKeyDown={event => switchWithKeys(event, index)}>
          {labels[tab]}{total > 0 && <small className="book-index-tab-count" aria-hidden="true">{total}</small>}
        </button>;
      })}
    </div>
    {(count > 0 || query) && <div className="book-index-search">
      <Search size={15} aria-hidden="true"/>
      <input ref={search} type="text" aria-label={hint} placeholder={hint} data-testid="reader-index-search"
        value={query} onChange={event => updateQuery(event.target.value)} onKeyDown={event => {
          if (event.key === "Escape" && query) {
            event.preventDefault(); event.stopPropagation(); updateQuery("");
          }
        }}/>
      {query && <button type="button" title="Clear search" aria-label="Clear search" onClick={() => {
        updateQuery(""); search.current?.focus();
      }}><X size={14}/></button>}
    </div>}
    <div key={panel} className="reader-side-list" id={`reader-list-${panel}`} role="tabpanel" tabIndex={0} aria-labelledby={`reader-tab-${panel}`}>
      {panel === "contents" ? <ContentsIndex titles={titles} isPdf={isPdf} section={section} query={query} onJump={onChapter}/> :
        status === "loading" ? <p className="reader-mark-list-status" role="status">Loading {panel}…</p> :
        status === "error" ? <div className="reader-mark-list-status" role="alert">Couldn't load {panel}. {error} <button type="button" onClick={onRetry}>Retry</button></div> :
        panel === "bookmarks" ? <BookmarkIndex {...savedProps} marks={bookmarks} currentId={currentId}/> :
        <HighlightIndex {...savedProps} marks={highlights}/>}
    </div>
    {canUndo && <div className="book-index-undo"><span role="status">{removed.kind === "bookmark" ? "Bookmark" : "Highlight"} removed.</span>
      <button type="button" data-testid="reader-undo-removal" disabled={busy} onClick={onUndo}>Undo</button></div>}
    {panel === "highlights" && <div className="book-index-ink reader-color" role="group" aria-label="Ink for new highlights">
      <span>Marker ink</span>{colors.map(ink => <button key={ink} type="button" data-color={ink}
        aria-pressed={color === ink} aria-label={ink + " highlight"} title={ink[0].toUpperCase() + ink.slice(1) + " ink"} onClick={() => onColor(ink)}>
        {color === ink && <Check size={12} strokeWidth={2.5}/>}
      </button>)}
    </div>}
  </aside>;
}
