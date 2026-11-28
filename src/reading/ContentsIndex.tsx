import { useLayoutEffect, useMemo, useRef } from "react";
import { indexWords, matchesIndex } from "./indexSearch";

interface Props {
  titles: string[];
  isPdf: boolean;
  section: number;
  query: string;
  onJump: (index: number) => void;
}

// Keep the publisher's number, even when cover pages make it differ from the spine index.
const numberedHeading = /^(\d+(?:\.\d+)*|[IVXLCDM]+)\s*[.):–—-]\s+(.+)$/iu;
const labeledHeading = /^(?:chapter|section|part|book)\s+(?:\d+|[IVXLCDM]+)\b/i;
const pageQuery = /^(?:(?:pages?|pp?\.?)\s*)?(\d+)(?:\s*[-–—]\s*(\d+))?$/i;
const sectionQuery = /^sections?\s+(\d+)$/i;

export function ContentsIndex({ titles, isPdf, section, query, onJump }: Props) {
  const current = useRef<HTMLButtonElement>(null);
  const entries = useMemo(() => titles.map((original, index) => {
    const title = original.trim() || `${isPdf ? "Page" : "Section"} ${index + 1}`;
    const numbered = numberedHeading.exec(title);
    return { index, title, number: numbered?.[1], name: numbered?.[2] ?? title };
  }), [titles, isPdf]);
  const hasBookNumbers = entries.some(entry => entry.number || labeledHeading.test(entry.title));
  const pagesOnly = isPdf && entries.every(entry => entry.title === `Page ${entry.index + 1}`);
  const search = query.trim();
  const words = indexWords(search);
  const locator = isPdf ? pageQuery.exec(search) : sectionQuery.exec(search);
  const matches = entries.filter(entry => {
    const ordinal = entry.index + 1;
    if (locator) return ordinal >= Number(locator[1]) && ordinal <= Number(locator[2] ?? locator[1]);
    return matchesIndex(words, `${entry.title} ${isPdf ? "Page" : "Section"} ${ordinal}`);
  });

  useLayoutEffect(() => {
    if (!search) current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [section, search, titles]);

  if (!matches.length) {
    const message = search ? (isPdf ? "No pages match your search." : "No sections match your search.") : "No contents available.";
    return <p className="index-empty" role="status">{message}</p>;
  }

  return <ol className={"index-contents-list" + (pagesOnly ? " is-pages" : "")} aria-label={isPdf ? "Pages" : "Table of contents"}>
    {matches.map(({ index, title, number, name }) => <li key={index}>
      <button type="button" className="index-contents-jump" data-testid={`reader-contents-${index}`}
        aria-label={title} aria-current={index === section ? "page" : undefined}
        ref={index === section ? current : undefined} onClick={() => onJump(index)}>
        {pagesOnly ? <span className="index-page-number">{index + 1}</span> : <>
          <span className="index-contents-number" aria-hidden="true">{number ?? (hasBookNumbers ? "" : index + 1)}</span>
          <span className="index-contents-name" dir="auto">{name}</span>
        </>}
      </button>
    </li>)}
  </ol>;
}
