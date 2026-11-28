import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronRight, FileText, Hash, Search, Tags, X } from "lucide-react";
import { normalizeTag } from "../lib/tags";
import type { NoteSummary } from "../types";
import { ModalDialog } from "./ModalDialog";
import "../styles/tags-browser.css";

interface TagBrowserProps {
  notes: NoteSummary[];
  onOpenNote: (note: NoteSummary) => void;
  onClose: () => void;
  initialTag?: string;
}

interface TagGroup {
  path: string;
  label: string;
  ancestors: string[];
  noteIds: Set<string>;
  hasChildren: boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function buildTagIndex(notes: NoteSummary[]) {
  const groups = new Map<string, TagGroup>();
  const taggedNotes: NoteSummary[] = [];
  for (const note of notes) {
    let isTagged = false;
    for (const tag of note.tags ?? []) {
      const path = normalizeTag(tag);
      const parts = path.split("/");
      if (parts.some(part => !part)) continue;
      isTagged = true;
      const ancestors: string[] = [];
      let prefix = "";
      for (const [index, label] of parts.entries()) {
        prefix = prefix ? prefix + "/" + label : label;
        let group = groups.get(prefix);
        if (!group) {
          group = { path: prefix, label, ancestors: [...ancestors], noteIds: new Set(), hasChildren: false };
          groups.set(prefix, group);
        }
        group.noteIds.add(note.id);
        if (index < parts.length - 1) group.hasChildren = true;
        ancestors.push(prefix);
      }
    }
    if (isTagged) taggedNotes.push(note);
  }

  // Compare each component separately, keeping a parent and its children together.
  const sorted = [...groups.values()].sort((left, right) => {
    const a = left.path.split("/");
    const b = right.path.split("/");
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const order = collator.compare(a[i], b[i]) || a[i].localeCompare(b[i]);
      if (order) return order;
    }
    return a.length - b.length;
  });
  taggedNotes.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || collator.compare(a.title, b.title));
  return { groups, sorted, taggedNotes };
}

export function TagBrowser({ notes, onOpenNote, onClose, initialTag }: TagBrowserProps) {
  const { groups, sorted, taggedNotes } = useMemo(() => buildTagIndex(notes), [notes]);
  const initial = normalizeTag(initialTag ?? "");
  const [selectedPath, setSelectedPath] = useState(initial);
  const [expanded, setExpanded] = useState(() => {
    const parts = initial.split("/");
    const parents = parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
    return new Set(parents);
  });
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  const query = normalizeTag(search);
  const matches = useMemo(() => sorted.filter(group => group.path.includes(query)), [sorted, query]);
  const selected = groups.get(selectedPath);
  const active = selected?.path.includes(query) ? selected : undefined;
  const matchingIds = useMemo(() => {
    if (!query || active) return undefined;
    const ids = new Set<string>();
    for (const match of matches) for (const id of match.noteIds) ids.add(id);
    return ids;
  }, [query, active, matches]);
  const ids = active?.noteIds ?? matchingIds;
  const visibleNotes = ids ? taggedNotes.filter(note => ids.has(note.id)) : taggedNotes;
  const rows = query ? matches : sorted.filter(group => group.ancestors.every(parent => expanded.has(parent)));
  const select = (group: TagGroup) => {
    setSelectedPath(group.path);
    if (group.ancestors.length) setExpanded(previous => new Set([...previous, ...group.ancestors]));
  };
  const toggle = (path: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  });
  const noteCount = visibleNotes.length;

  return (
    <ModalDialog open title="Tags" onClose={onClose} testId="tag-browser">
      <div className="tag-browser">
        <div className="tag-browser-search">
          <Search size={16} aria-hidden="true" />
          <input ref={input} type="search" aria-label="Search tags" placeholder="Search tags…"
            data-testid="tag-browser-search" value={search} onChange={event => setSearch(event.target.value)} />
          {search && <button type="button" aria-label="Clear tag search" onClick={() => { setSearch(""); input.current?.focus(); }}>
            <X size={15} aria-hidden="true" />
          </button>}
        </div>
        {!sorted.length ? (
          <div className="tag-browser-empty">
            <Tags size={22} strokeWidth={1.5} aria-hidden="true" />
            <h2>No tags yet</h2>
            <p>Type a tag like <code>#reading</code> or <code>#reading/books</code> in a note to find it here.</p>
          </div>
        ) : (
          <div className="tag-browser-columns">
            <nav className="tag-browser-index scroller" aria-label="Tags">
              <button className="tag-browser-all" type="button" aria-pressed={!active}
                data-testid="tag-select-all" onClick={() => setSelectedPath("")}>
                <Tags size={15} aria-hidden="true" /> {query ? "All matching tags" : "All tags"}
              </button>
              <ul className="tag-browser-list">
                {rows.map(group => (
                  <li key={group.path} className="tag-browser-group" data-active={active === group}
                    style={{ paddingInlineStart: query ? 0 : Math.min(group.ancestors.length, 5) * 12 }}>
                    {group.hasChildren && !query ? (
                      <button type="button" className="tag-browser-toggle" aria-expanded={expanded.has(group.path)}
                        aria-label={(expanded.has(group.path) ? "Collapse " : "Expand ") + group.path}
                        data-testid={"tag-expand-" + group.path} onClick={() => toggle(group.path)}>
                        {expanded.has(group.path) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    ) : <span className="tag-browser-symbol" aria-hidden="true"><Hash size={13} /></span>}
                    <button type="button" className="tag-browser-select" onClick={() => select(group)}
                      title={"#" + group.path} aria-label={"#" + group.path + ", " + group.noteIds.size + (group.noteIds.size === 1 ? " note" : " notes")}
                      aria-pressed={active === group} data-testid={"tag-select-" + group.path}>
                      <bdi>{query ? group.path : group.label}</bdi>
                      <span className="tag-browser-count">{group.noteIds.size}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {rows.length === 0 && <p className="tag-browser-no-tags">No matching tags</p>}
            </nav>
            <section className="tag-browser-results" aria-label="Matching notes">
              <header className="tag-browser-heading">
                <h2 title={active?.path}>{active ? <bdi>#{active.path}</bdi> : query ? "Matching notes" : "Tagged notes"}</h2>
                <span aria-live="polite" data-testid="tag-match-count">{noteCount} {noteCount === 1 ? "note" : "notes"}</span>
              </header>
              {visibleNotes.length ? (
                <ul className="tag-browser-note-list scroller">
                  {visibleNotes.map(note => (
                    <li key={note.id}>
                      <button type="button" className="tag-browser-note" data-testid={"tag-note-" + note.id} onClick={() => onOpenNote(note)}>
                        <FileText size={17} strokeWidth={1.65} aria-hidden="true" />
                        <span className="tag-browser-note-text">
                          <strong dir="auto">{note.title || "Untitled note"}</strong>
                          <span dir="auto">{[note.space_name, note.folder_name].filter(Boolean).join(" / ")}</span>
                        </span>
                        <ArrowUpRight size={15} className="tag-browser-open" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="tag-browser-no-notes">Try a different tag name.</p>}
            </section>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
