import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, X } from "lucide-react";
import { docTextBlocks, findKey, getFindState, setFind, type FindAction } from "../extensions/FindInNote";
import {
  findInBlocks,
  findInText,
  matchIndexFrom,
  matchLabel,
  replaceAllInText,
  stepMatch,
  type FindRange,
} from "../lib/findInNote";
import "../styles/find-bar.css";

interface FindBarProps {
  editor: Editor | null;
  /** Markdown view: search the source text instead of the rich editor. */
  textMode: boolean;
  text: string;
  getTextarea: () => HTMLTextAreaElement | null;
  onReplaceText: (next: string) => void;
  showReplace: boolean;
  onToggleReplace: () => void;
  /** Goes up each time Ctrl+F / Ctrl+H is pressed, so the query field is focused again. */
  openSeq: number;
  seed: string;
  onClose: () => void;
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let at = el; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight && /(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

/** Scrolls so a point (viewport y) sits comfortably inside its scroller. */
function revealY(scroller: HTMLElement | null, top: number, bottom: number) {
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const pad = 56;
  if (top < box.top + pad || bottom > box.bottom - pad) {
    scroller.scrollTop += top - box.top - box.height / 3;
  }
}

function revealInEditor(view: EditorView, pos: number) {
  try {
    const at = view.coordsAtPos(pos);
    revealY(scrollParent(view.dom.parentElement), at.top, at.bottom);
  } catch {
    // Position no longer in the document; nothing to show.
  }
}

function revealInTextarea(ta: HTMLTextAreaElement, text: string, from: number) {
  const style = getComputedStyle(ta);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6 || 20;
  const line = text.slice(0, from).split("\n").length - 1;
  const y = line * lineHeight;
  if (ta.scrollHeight > ta.clientHeight + 1) {
    ta.scrollTop = Math.max(0, y - ta.clientHeight / 3);
    return;
  }
  const top = ta.getBoundingClientRect().top + (parseFloat(style.paddingTop) || 0) + y;
  revealY(scrollParent(ta.parentElement), top, top + lineHeight);
}

export function FindBar({
  editor,
  textMode,
  text,
  getTextarea,
  onReplaceText,
  showReplace,
  onToggleReplace,
  openSeq,
  seed,
  onClose,
}: FindBarProps) {
  const [query, setQuery] = useState(seed);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [replacement, setReplacement] = useState("");
  const queryRef = useRef<HTMLInputElement | null>(null);
  const replaceRef = useRef<HTMLInputElement | null>(null);

  // Rich editor: the plugin holds the matches; mirror only what the bar shows.
  const [rich, setRich] = useState({ total: 0, current: -1 });
  // Markdown text: matches worked out here.
  const textRanges = useMemo(
    () => (textMode ? findInText(text, query, { caseSensitive }) : []),
    [textMode, text, query, caseSensitive],
  );
  const [textCurrent, setTextCurrent] = useState(-1);
  const textAnchor = useRef(0);

  // Focus (and select) the query each time the shortcut is pressed.
  useEffect(() => {
    if (seed) setQuery(seed);
    const field = queryRef.current;
    if (field) { field.focus(); field.select(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSeq]);

  const dispatch = useCallback((action: FindAction) => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(setFind(editor.state.tr, action));
  }, [editor]);

  // Keep the rich editor's highlights in step with the query.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (textMode) { dispatch({ type: "clear" }); return; }
    dispatch({ type: "search", query, caseSensitive });
    const s = getFindState(editor.state);
    if (s.current >= 0) revealInEditor(editor.view, s.ranges[s.current].from);
  }, [editor, textMode, query, caseSensitive, dispatch]);

  useEffect(() => {
    if (!editor) return;
    const read = () => {
      const s = getFindState(editor.state);
      setRich(prev => (prev.total === s.ranges.length && prev.current === s.current ? prev : { total: s.ranges.length, current: s.current }));
    };
    read();
    editor.on("transaction", read);
    return () => {
      editor.off("transaction", read);
    };
  }, [editor]);

  // Closing takes the highlights away.
  useEffect(() => () => {
    if (editor && !editor.isDestroyed && findKey.getState(editor.state)?.query) {
      editor.view.dispatch(setFind(editor.state.tr, { type: "clear" }));
    }
  }, [editor]);

  // Markdown text: a new query starts from the cursor.
  useEffect(() => {
    if (!textMode) return;
    textAnchor.current = getTextarea()?.selectionStart ?? 0;
  }, [textMode, query, caseSensitive, getTextarea]);

  // Markdown text: when the query or the text changes, stay on the match nearest the last one.
  useEffect(() => {
    if (!textMode) return;
    setTextCurrent(matchIndexFrom(textRanges, textAnchor.current));
  }, [textMode, textRanges]);

  const selectInTextarea = (r: FindRange | undefined) => {
    const ta = getTextarea();
    if (!ta || !r) return;
    ta.setSelectionRange(r.from, r.to);
    revealInTextarea(ta, ta.value, r.from);
  };

  const total = textMode ? textRanges.length : rich.total;
  const current = textMode ? textCurrent : rich.current;

  const go = (dir: 1 | -1) => {
    if (!total) return;
    const next = stepMatch(current, total, dir);
    if (textMode) {
      setTextCurrent(next);
      textAnchor.current = textRanges[next].from;
      selectInTextarea(textRanges[next]);
      return;
    }
    if (!editor) return;
    dispatch({ type: "go", index: next });
    const s = getFindState(editor.state);
    if (s.current >= 0) revealInEditor(editor.view, s.ranges[s.current].from);
  };

  const replaceOne = () => {
    if (!query || current < 0) return;
    if (textMode) {
      const r = textRanges[current];
      if (!r) return;
      textAnchor.current = r.from + replacement.length;
      onReplaceText(text.slice(0, r.from) + replacement + text.slice(r.to));
      return;
    }
    if (!editor) return;
    const s = getFindState(editor.state);
    const r = s.ranges[s.current];
    if (!r) return;
    const tr = editor.state.tr;
    if (replacement) tr.insertText(replacement, r.from, r.to);
    else tr.delete(r.from, r.to);
    // Look again from just after the new text, so a replacement that contains the query is not found again.
    tr.setMeta(findKey, { type: "search", query, caseSensitive, from: tr.mapping.map(r.to, 1) } satisfies FindAction);
    tr.setMeta("uiEvent", "replace");
    editor.view.dispatch(tr);
    const after = getFindState(editor.state);
    if (after.current >= 0) revealInEditor(editor.view, after.ranges[after.current].from);
  };

  const replaceAll = () => {
    if (!query) return;
    if (textMode) {
      const out = replaceAllInText(text, query, replacement, { caseSensitive });
      if (out.count) onReplaceText(out.text);
      return;
    }
    if (!editor) return;
    const ranges = findInBlocks(docTextBlocks(editor.state.doc), query, { caseSensitive }, Number.MAX_SAFE_INTEGER);
    if (!ranges.length) return;
    // One transaction, so one Ctrl+Z puts every match back.
    const tr = editor.state.tr;
    for (let i = ranges.length - 1; i >= 0; i--) {
      const r = ranges[i];
      if (replacement) tr.insertText(replacement, r.from, r.to);
      else tr.delete(r.from, r.to);
    }
    tr.setMeta(findKey, { type: "search", query, caseSensitive } satisfies FindAction);
    tr.setMeta("uiEvent", "replace");
    editor.view.dispatch(tr);
  };

  const close = () => {
    if (textMode) {
      const ta = getTextarea();
      const r = textRanges[textCurrent];
      onClose();
      if (ta) {
        ta.focus();
        if (r) { ta.setSelectionRange(r.from, r.to); revealInTextarea(ta, ta.value, r.from); }
      }
      return;
    }
    if (editor && !editor.isDestroyed) {
      const s = getFindState(editor.state);
      const r = s.ranges[s.current];
      onClose();
      if (r) {
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, r.from, r.to)));
        revealInEditor(editor.view, r.from);
      }
      editor.view.focus();
      return;
    }
    onClose();
  };

  const onQueryKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };
  const onReplaceKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); if (e.ctrlKey || e.metaKey) replaceAll(); else replaceOne(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };

  const label = matchLabel(current, total, query);

  return (
    <div
      className="find-bar"
      role="search"
      aria-label="Find in note"
      data-testid="find-bar"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}
    >
      <div className="find-bar-row">
        <button
          type="button"
          className="find-bar-btn find-bar-toggle"
          aria-label={showReplace ? "Hide replace" : "Show replace"}
          aria-expanded={showReplace}
          title={showReplace ? "Hide replace" : "Replace (Ctrl+H)"}
          onClick={onToggleReplace}
          data-testid="find-toggle-replace"
        >
          {showReplace ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <input
          ref={queryRef}
          className="find-bar-input"
          type="text"
          placeholder="Find"
          aria-label="Find"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onQueryKey}
          data-testid="find-input"
        />
        <span className={`find-bar-count${query && !total ? " is-empty" : ""}`} aria-live="polite" data-testid="find-count">
          {label}
        </span>
        <button
          type="button"
          className={`find-bar-btn${caseSensitive ? " is-on" : ""}`}
          aria-label="Match case"
          aria-pressed={caseSensitive}
          title="Match case"
          onClick={() => setCaseSensitive((v) => !v)}
          data-testid="find-case"
        >
          <CaseSensitive size={15} />
        </button>
        <button type="button" className="find-bar-btn" aria-label="Previous match" title="Previous (Shift+Enter)"
          disabled={!total} onClick={() => go(-1)} data-testid="find-prev">
          <ChevronUp size={14} />
        </button>
        <button type="button" className="find-bar-btn" aria-label="Next match" title="Next (Enter)"
          disabled={!total} onClick={() => go(1)} data-testid="find-next">
          <ChevronDown size={14} />
        </button>
        <button type="button" className="find-bar-btn" aria-label="Close find" title="Close (Esc)" onClick={close} data-testid="find-close">
          <X size={14} />
        </button>
      </div>
      {showReplace ? (
        <div className="find-bar-row">
          <span className="find-bar-spacer" aria-hidden="true" />
          <input
            ref={replaceRef}
            className="find-bar-input"
            type="text"
            placeholder="Replace"
            aria-label="Replace with"
            spellCheck={false}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={onReplaceKey}
            data-testid="replace-input"
          />
          <button type="button" className="find-bar-text-btn" disabled={current < 0} onClick={replaceOne}
            title="Replace (Enter)" data-testid="replace-one">
            Replace
          </button>
          <button type="button" className="find-bar-text-btn" disabled={!total} onClick={replaceAll}
            title="Replace all (Ctrl+Enter)" data-testid="replace-all">
            All
          </button>
        </div>
      ) : null}
    </div>
  );
}
