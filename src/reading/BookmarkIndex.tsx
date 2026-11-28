import { useLayoutEffect, useRef } from "react";
import { Bookmark, Trash2 } from "lucide-react";
import type { BookMark } from "./books";
import { indexWords, matchesIndex } from "./indexSearch";
import { excerpt, parsePlace } from "./locations";

export interface MarkIndexProps {
  marks: BookMark[];
  isPdf: boolean;
  titles: string[];
  currentId?: string;
  query: string;
  onJump: (mark: BookMark) => void;
  onRemove: (mark: BookMark) => void;
  disabled: boolean;
}

function areaPosition(rect: number[]) {
  const x = rect[0] + rect[2] / 2;
  const y = rect[1] + rect[3] / 2;
  const vertical = y < 1 / 3 ? "Upper" : y > 2 / 3 ? "Lower" : "Middle";
  const horizontal = x < 1 / 3 ? "left" : x > 2 / 3 ? "right" : "";
  if (horizontal) return `${vertical} ${horizontal} of page`;
  return vertical === "Middle" ? "Center of page" : `${vertical} part of page`;
}

function describeEntry(mark: BookMark, isPdf: boolean, titles: string[]) {
  const place = parsePlace(mark.location);
  const unit = isPdf ? "page" : "section";
  const location = `${isPdf ? "Page" : "Section"} ${place.section + 1}`;
  const heading = titles[place.section]?.trim() || mark.label.trim() || location;
  let quote = mark.quote.replace(/\s+/g, " ").trim();
  if (mark.kind === "bookmark" && place.end === undefined) {
    // Automatic previews at the start of a chapter can include its heading.
    const prefix = heading.replace(/\s+/g, " ");
    if (quote.startsWith(prefix + " ") || (place.fraction === 0 && !place.start && quote.startsWith(prefix))) {
      quote = quote.slice(prefix.length).trimStart();
    }
  }
  const part = place.fraction > 0 ? `${Math.round(place.fraction * 100)}% into ${unit}` : "";
  let primary = quote;
  let detail = part;
  if (place.rect) {
    primary = quote || "Highlighted area";
    detail = areaPosition(place.rect);
  } else if (!quote || (mark.kind === "bookmark" && quote === heading)) {
    if (part) primary = part;
    else if (mark.kind === "highlight") primary = "Highlighted passage";
    else primary = place.start ? "Bookmarked passage" : `Start of ${unit}`;
    detail = "";
  }
  return { mark, place, heading, location, primary, detail };
}

type Entry = ReturnType<typeof describeEntry>;

function indexEntries(marks: BookMark[], isPdf: boolean, titles: string[], query: string) {
  const words = indexWords(query);
  const entries = marks.map(mark => describeEntry(mark, isPdf, titles)).filter(entry => {
    if (words.length === 0) return true;
    const text = [entry.heading, entry.location, entry.primary, entry.detail, entry.mark.label,
      entry.mark.kind === "highlight" ? entry.mark.color : ""].join(" ");
    return matchesIndex(words, text);
  });
  entries.sort((a, b) => a.place.section - b.place.section || a.place.fraction - b.place.fraction ||
    (a.place.start ?? 0) - (b.place.start ?? 0) || (a.place.rect?.[1] ?? 0) - (b.place.rect?.[1] ?? 0));
  const groups = new Map<number, Entry[]>();
  for (const entry of entries) {
    const section = entry.place.section;
    const group = groups.get(section);
    if (group) group.push(entry);
    else groups.set(section, [entry]);
  }
  return groups;
}

export function SavedMarkIndex({ marks, isPdf, titles, currentId, query, onJump, onRemove, disabled,
  kind }: MarkIndexProps & { kind: BookMark["kind"] }) {
  const container = useRef<HTMLDivElement>(null);
  const removed = useRef<{ id: string; index: number } | null>(null);
  const groups = indexEntries(marks, isPdf, titles, query);
  const bookmark = kind === "bookmark";
  const plural = bookmark ? "bookmarks" : "highlights";

  useLayoutEffect(() => {
    const prior = removed.current;
    if (!prior || marks.some(mark => mark.id === prior.id)) return;
    removed.current = null;
    if (!container.current || document.activeElement !== document.body) return;
    const buttons = container.current.querySelectorAll<HTMLButtonElement>(".book-index-jump");
    const next = buttons[Math.min(prior.index, buttons.length - 1)];
    (next || container.current.querySelector<HTMLElement>(".book-index-empty"))?.focus({ preventScroll: true });
  }, [marks]);

  function remove(mark: BookMark, button: HTMLButtonElement) {
    const controls = Array.from(container.current?.querySelectorAll<HTMLButtonElement>(".book-index-remove") ?? []);
    removed.current = { id: mark.id, index: controls.indexOf(button) };
    onRemove(mark);
  }

  return <div className="book-index-marks" data-kind={kind} ref={container}>
    {Array.from(groups, ([section, entries]) => {
      const heading = entries[0].heading;
      const headingId = `reader-${kind}-section-${section}`;
      return <section key={section} className="book-index-group" aria-labelledby={headingId}>
        <h3 id={headingId} className="book-index-group-title" dir="auto">{heading}</h3>
        <ol className="book-index-entries" aria-labelledby={headingId}>
          {entries.map(({ mark, primary, detail }) => <li key={mark.id} className="book-index-entry"
            data-current={mark.id === currentId} data-color={bookmark ? undefined : mark.color}>
            <button type="button" className={bookmark ? "book-index-jump reader-bookmark-open" : "book-index-jump"}
              data-testid={"reader-jump-" + mark.id} aria-current={mark.id === currentId ? "location" : undefined}
              onClick={() => onJump(mark)}>
              {bookmark ? <Bookmark className="book-index-entry-symbol" size={14} aria-hidden="true" />
                : <span className="book-index-entry-symbol" data-color={mark.color} role="img" aria-label={`${mark.color} highlight`} />}
              <span className="book-index-entry-text">
                <span className="book-index-entry-excerpt" dir="auto">{primary}</span>
                {detail && <span className="book-index-entry-location">{detail}</span>}
              </span>
            </button>
            <button type="button" className={bookmark ? "book-index-remove reader-bookmark-delete" : "book-index-remove"}
              data-testid={"reader-delete-" + mark.id} disabled={disabled} title={`Remove ${kind}`}
              aria-label={`Remove ${kind}, ${excerpt(primary, 80)}. ${excerpt(heading, 80)}`}
              onClick={event => remove(mark, event.currentTarget)}><Trash2 size={15} aria-hidden="true" /></button>
          </li>)}
        </ol>
      </section>;
    })}
    {groups.size === 0 && <p className="book-index-empty" role="status" tabIndex={-1}>
      {query.trim() ? `No ${plural} match your search.` : bookmark
        ? "Pull down the red ribbon to bookmark your place." : "Select a passage in the book to highlight it."}
    </p>}
  </div>;
}

export function BookmarkIndex(props: MarkIndexProps) {
  return <SavedMarkIndex {...props} kind="bookmark" />;
}
