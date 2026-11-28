import { useEffect, useMemo, useRef, useState } from "react";
import { ScanText, Search, X } from "lucide-react";
import type { Book } from "./books";
import type { ReflowDocument } from "./reflow";
import type { Place } from "./locations";
import { recognizePdfPage } from "./pdfEngine";
import { hitExcerpt, loadBookText, matchBookText, searchPhrase, type SearchGroup, type SearchText } from "./bookTextSearch";
import "./bookSearch.css";

interface Props {
  book: Book;
  titles: string[];
  reflow: ReflowDocument | null;
  onJump: (place: Place) => void;
  onClose: () => void;
  onRecognized: (section: number) => void;
}
interface Results { groups: SearchGroup[]; scanned: number[]; done: number; failures: number[] }
const initial = (): Results => ({groups: [], scanned: [], done: 0, failures: []});
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const breathe = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export function BookSearch({book, titles, reflow, onJump, onClose, onRecognized}: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results>(initial);
  const [visible, setVisible] = useState(40);
  const [revision, setRevision] = useState(0);
  const [scan, setScan] = useState<{done: number; total: number} | null>(null);
  const [scanMessage, setScanMessage] = useState("");
  const scanController = useRef<AbortController | null>(null);
  const recognized = useRef(onRecognized);
  recognized.current = onRecognized;
  const cache = useMemo(() => new Map<number, SearchText>(), [book.id, reflow]);
  const input = useRef<HTMLInputElement>(null);
  const pdf = book.format === "pdf";
  const needle = searchPhrase(query);

  useEffect(() => {
    input.current?.focus();
    return () => { scanController.current?.abort(); };
  }, [book.id]);

  useEffect(() => {
    const controller = new AbortController();
    setVisible(40); setResults(initial());
    if (!needle && !pdf) return;
    const timer = setTimeout(async () => {
      const groups: SearchGroup[] = [], scanned: number[] = [], failures: number[] = [];
      let lastUpdate = performance.now();
      for (let section = 0; section < titles.length; section++) {
        if (controller.signal.aborted) return;
        try {
          let source = cache.get(section);
          if (!source) {
            source = await loadBookText(book, section, reflow);
            if (controller.signal.aborted) return;
            cache.set(section, source);
          }
          if (source.scanned) scanned.push(section);
          if (needle) {
            const hits = matchBookText(source, needle);
            if (hits.length) groups.push({section, source, hits});
          }
        } catch {
          if (controller.signal.aborted) return;
          failures.push(section);
        }
        if (performance.now() - lastUpdate > 40 || section + 1 === titles.length) {
          setResults({groups: groups.slice(), scanned: scanned.slice(), failures: failures.slice(), done: section + 1});
          await breathe(); lastUpdate = performance.now();
        }
      }
    }, needle ? 160 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [needle, pdf, book.id, cache, reflow, titles, revision]);

  async function recognizeScans() {
    if (scanController.current || !results.scanned.length) return;
    const controller = new AbortController();
    scanController.current = controller;
    const pages = results.scanned.slice();
    let count = 0, readable = 0;
    setScanMessage(""); setScan({done: 0, total: pages.length});
    try {
      for (const section of pages) {
        if (controller.signal.aborted) break;
        const text = await recognizePdfPage(book, section, controller.signal);
        cache.set(section, {text, scanned: false});
        recognized.current(section);
        if (text) readable++;
        count++;
        if (!controller.signal.aborted) setScan({done: count, total: pages.length});
      }
      if (count === pages.length) setScanMessage(readable ? `Text recognized on ${readable} of ${count} ${count === 1 ? "page" : "pages"}.` : "Recognition finished. No readable text was found.");
    } catch (e) {
      if (!controller.signal.aborted) setScanMessage(errorText(e));
    } finally {
      scanController.current = null;
      setScan(null); setRevision(value => value + 1);
    }
  }

  const total = results.groups.reduce((n, section) => n + section.hits.length, 0);
  const complete = results.done === titles.length;
  let remaining = visible;
  return <aside className="reader-side book-index book-search" aria-label="Search this book" data-testid="reader-book-search"
    onKeyDown={e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); input.current?.focus(); input.current?.select(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    }}>
    <header className="book-search-header"><h2>Search this book</h2>
      <button type="button" aria-label="Close book search" onClick={onClose}><X size={17}/></button></header>
    <label className="book-index-search book-search-field"><Search size={16} aria-hidden="true"/>
      <input ref={input} type="search" dir="auto" data-testid="reader-book-search-input" aria-label="Search book text" placeholder="Find a word or phrase"
        value={query} onChange={e => setQuery(e.target.value)}/></label>
    {needle && <p role="status" className="book-search-status">
      {complete ? (total ? `${total} ${total === 1 ? "match" : "matches"}` : "No matches.") : `Searching ${results.done} of ${titles.length} ${pdf ? "pages" : "sections"}…`}
    </p>}
    {results.failures.length > 0 && <div className="book-search-notice" role="status">
      Couldn’t read {results.failures.length} {pdf ? (results.failures.length === 1 ? "page" : "pages") : (results.failures.length === 1 ? "section" : "sections")}. <button type="button" onClick={() => setRevision(n => n + 1)}>Retry</button>
    </div>}
    {pdf && (scan || (complete && results.scanned.length > 0) || scanMessage) && <div className="book-search-ocr">
      {scan ? <><p role="status">Recognizing page {Math.min(scan.done + 1, scan.total)} of {scan.total}…</p>
        <button type="button" onClick={() => scanController.current?.abort()}>Stop recognition</button></> :
        <>{results.scanned.length > 0 && <><p>{results.scanned.length === 1 ? "One scanned page has no text layer." : `${results.scanned.length} scanned pages have no text layer.`} Recognize the text on this device to search it or read it aloud.</p>
          <button type="button" data-testid="reader-book-ocr" onClick={() => void recognizeScans()}><ScanText size={15}/> Recognize text</button></>}
          {scanMessage && <p role="status">{scanMessage}</p>}</>}
    </div>}
    <div className="book-search-results scroller">
      {results.groups.map(({section, source, hits}) => {
        const batch = hits.slice(0, remaining); remaining -= batch.length;
        if (!batch.length) return null;
        return <section key={section}><h3 dir="auto">{titles[section]}</h3><ul>{batch.map(hit => {
          const excerpt = hitExcerpt(source, hit);
          return <li key={hit.start}><button type="button" data-testid={`reader-search-hit-${section}-${hit.start}`}
            onClick={() => onJump({section, fraction: 0, start: hit.start, end: hit.end})}>
            <span dir="auto">{excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}</span></button></li>;
        })}</ul></section>;
      })}
      {total > visible && <button type="button" className="book-search-more" onClick={() => setVisible(n => n + 40)}>Show more matches</button>}
    </div>
  </aside>;
}
