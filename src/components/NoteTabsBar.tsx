import { usePaneKeys } from "../windows/paneScope";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, List, PanelLeft, PanelRight, X } from "lucide-react";
import type { OpenTab, Space } from "../types";
import "../styles/note-bar.css";

/** Colours a tab can wear, so a note is easy to spot across spaces. */
export const TAB_COLORS = [
  { id: "amber", value: "#e9a463" }, { id: "rose", value: "#e58f9e" }, { id: "violet", value: "#a995e6" },
  { id: "sky", value: "#76b3e3" }, { id: "sage", value: "#8fc49e" }, { id: "slate", value: "#9aa3ad" },
] as const;

interface NoteTabsBarProps {
  tabs: OpenTab[];
  spaces: Space[];
  activeSpaceId: string | null;
  activeNoteId: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  sidekickOpen: boolean;
  onToggleSidekick: () => void;
  /** The folders rail and the notes list can each be closed, to leave only the note. */
  railOpen: boolean;
  listOpen: boolean;
  onToggleRail: () => void;
  onToggleList: () => void;
  onBack: () => void;
  onForward: () => void;
  onSelectTab: (tab: OpenTab) => void;
  onCloseTab: (tab: OpenTab) => void;
  onColorTab: (tab: OpenTab, color: string | undefined) => void;
}

/**
 * The bar above the note: back and forward through everything you've opened, a tab for every
 * note (from any space), a colour for each tab, and the Sidekick.
 */
export function NoteTabsBar({
  tabs, spaces, activeSpaceId, activeNoteId, canGoBack, canGoForward, sidekickOpen, onToggleSidekick, railOpen, listOpen, onToggleRail, onToggleList,
  onBack, onForward, onSelectTab, onCloseTab, onColorTab,
}: NoteTabsBarProps) {
  const ownsKeys = usePaneKeys();
  const [palette, setPalette] = useState<{ id: string; x: number; y: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const spaceName = (id: string) => spaces.find((s) => s.id === id)?.name ?? "";

  useEffect(() => {
    if (!palette) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest(".note-bar-palette")) setPalette(null); };
    const key = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return; if (e.key === "Escape") setPalette(null); };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key); };
  }, [palette]);

  // Keep the open note's tab in view.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [activeNoteId, tabs.length]);

  const tabFor = palette ? tabs.find((t) => t.id === palette.id) : undefined;

  return (
    <div className="note-bar" data-testid="note-tabs-bar">
      <div className="note-bar-panes" role="group" aria-label="Side panels">
        <button type="button" aria-pressed={railOpen} onClick={onToggleRail} title={railOpen ? "Hide folders" : "Show folders"} aria-label="Folders" data-testid="toggle-rail"><PanelLeft size={15} /></button>
        <button type="button" aria-pressed={listOpen} onClick={onToggleList} title={listOpen ? "Hide the notes list" : "Show the notes list"} aria-label="Notes list" data-testid="toggle-list"><List size={15} /></button>
      </div>
      <div className="note-bar-nav">
        <button type="button" onClick={onBack} disabled={!canGoBack} title="Back (Alt+Left)" aria-label="Go back" data-testid="note-tab-back">
          <ArrowLeft size={15} />
        </button>
        <button type="button" onClick={onForward} disabled={!canGoForward} title="Forward (Alt+Right)" aria-label="Go forward" data-testid="note-tab-forward">
          <ArrowRight size={15} />
        </button>
      </div>

      <div className="note-bar-tabs" role="tablist" aria-label="Open notes" ref={strip}>
        {tabs.map((tab) => {
          const active = tab.id === activeNoteId;
          const label = tab.title || "Untitled";
          const elsewhere = tab.space_id !== activeSpaceId;
          return (
            <div key={tab.id} className="note-bar-tab" data-active={active || undefined} data-tinted={tab.color ? true : undefined}
              style={tab.color ? { ["--tab" as string]: tab.color } : undefined} data-testid={`note-tab-${tab.id}`}>
              <button type="button" className="note-bar-dot" aria-label={`Colour for ${label}`} title="Choose a colour"
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPalette({ id: tab.id, x: r.left - 8, y: r.bottom + 8 }); }} />
              <button type="button" role="tab" aria-selected={active} className="note-bar-select" onClick={() => onSelectTab(tab)}
                title={`${label} · ${spaceName(tab.space_id)}`}>
                <span className="note-bar-title">{label}</span>
                {elsewhere && <span className="note-bar-space">{spaceName(tab.space_id)}</span>}
              </button>
              <button type="button" className="note-bar-close" onClick={(e) => { e.stopPropagation(); onCloseTab(tab); }}
                title={`Close ${label}`} aria-label={`Close ${label}`} data-testid={`close-tab-${tab.id}`}>
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      <button type="button" className="note-bar-sidekick" aria-pressed={sidekickOpen} onClick={onToggleSidekick}
        title="Sidekick: a space beside your note for excerpts, pictures and notes">
        <PanelRight size={15} /><span>Sidekick</span>
      </button>

      {palette && tabFor && (
        <div className="note-bar-palette" role="dialog" aria-label="Tab colour" style={{ left: palette.x, top: palette.y }}>
          {TAB_COLORS.map((c) => (
            <button key={c.id} type="button" aria-label={c.id} aria-pressed={tabFor.color === c.value} style={{ background: c.value }}
              onClick={() => { onColorTab(tabFor, c.value); setPalette(null); }} />
          ))}
          <button type="button" className="is-none" aria-label="No colour" aria-pressed={!tabFor.color}
            onClick={() => { onColorTab(tabFor, undefined); setPalette(null); }}><X size={11} /></button>
        </div>
      )}
    </div>
  );
}
