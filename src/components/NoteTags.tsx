import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Hash, Plus, X } from "lucide-react";
import { isValidTag, normalizeTag } from "../lib/tags";
import "../styles/note-tags.css";

interface Props {
  tags: string[];
  inline: string[];
  manual: string[];
  library: string[];
  disabled: boolean;
  onAssign: (tag: string) => void;
  onRemove: (tag: string) => void;
}

export function NoteTags({ tags, inline, manual, library, disabled, onAssign, onRemove }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(-1);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const queryTag = normalizeTag(query);
  const valid = isValidTag(query);
  const duplicate = manual.includes(queryTag);
  const choices = useMemo(() => {
    const results = library.filter(tag => !tags.includes(tag) && tag.includes(queryTag)).slice(0, 7);
    if (queryTag && valid && !duplicate && !results.includes(queryTag)) results.unshift(queryTag);
    return results;
  }, [library, tags, queryTag, valid, duplicate]);

  function close() {
    setOpen(false);
    setQuery("");
    setCursor(-1);
  }
  function submit(tag: string) {
    onAssign(tag);
    setQuery("");
    setCursor(-1);
    input.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!container.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  return <div className="note-tag-bar" ref={container} onBlur={e => {
    if (e.relatedTarget && !container.current?.contains(e.relatedTarget as Node)) close();
  }} onKeyDown={e => {
    if (open && e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); close(); trigger.current?.focus();
    }
  }}>
    <button ref={trigger} type="button" className="note-tag-trigger" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => open ? close() : setOpen(true)} disabled={disabled} data-testid="editor-tags-toggle">
      <Hash size={14} /><span>Tags</span><Plus size={12} />
    </button>
    {tags.length > 0 && <div className="note-tag-summary" aria-label="Note tags">
      {tags.slice(0, 3).map(tag => <button key={tag} type="button" onClick={() => setOpen(true)} title={"Manage #" + tag}>#{tag}</button>)}
      {tags.length > 3 && <button type="button" onClick={() => setOpen(true)} aria-label="Show all tags">+{tags.length - 3}</button>}
    </div>}
    {open && <div id={id} className="note-tag-panel" role="region" aria-label="Manage note tags" data-testid="editor-tags-panel">
      <label htmlFor={id + "-entry"}>Add a tag</label>
      <div className="note-tag-search">
        <Hash size={14} />
        <input ref={input} id={id + "-entry"} placeholder="work/project" autoComplete="off" spellCheck={false}
          value={query} data-testid="editor-tag-input" role="combobox" aria-autocomplete="list" aria-expanded={choices.length > 0}
          aria-controls={id + "-choices"} aria-activedescendant={cursor >= 0 && choices[cursor] ? id + "-option-" + cursor : undefined}
          onChange={e => {setQuery(e.target.value); setCursor(-1);}} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && choices.length) {
              e.preventDefault();
              setCursor(n => e.key === "ArrowDown" ? (n + 1) % choices.length : (n <= 0 ? choices.length - 1 : n - 1));
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const picked = choices[cursor] ?? (valid && !duplicate ? queryTag : "");
              if (picked) submit(picked);
            }
          }} />
      </div>
      {queryTag && (!valid || duplicate) && <p className="note-tag-help" role="status">
        {duplicate ? "This tag is already assigned." : "Use letters, numbers, hyphens, or underscores. Separate levels with a slash."}
      </p>}
      <ul className="note-tag-choices" role="listbox" id={id + "-choices"} aria-label="Suggested tags">
        {choices.map((tag, i) => <li key={tag} role="option" aria-selected={cursor === i} id={id + "-option-" + i}
          onMouseDown={e => e.preventDefault()} onClick={() => submit(tag)} className={cursor === i ? "is-active" : ""}>
          <span>#{tag}</span><small>{inline.includes(tag) ? "Assign" : library.includes(tag) ? "Add" : "Create"}</small>
        </li>)}
      </ul>
      {tags.length > 0 && <div className="note-tag-assigned">
        <h3>On this note</h3>
        {tags.map(tag => <div key={tag}>
          <span>#{tag}</span>{inline.includes(tag) && <small>In text</small>}
          <button type="button" aria-label={"Remove #" + tag} data-testid={"editor-tag-remove-" + tag}
            title={inline.includes(tag) ? "Remove this tag and its # markers from the text" : "Remove this tag from the note"}
            onClick={() => onRemove(tag)}><X size={13} /></button>
        </div>)}
      </div>}
    </div>}
  </div>;
}
