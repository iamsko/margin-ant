import { ArrowLeft, ArrowRight, X } from "lucide-react";
import type { OpenTab } from "../types";

interface NoteTabsBarProps {
  tabs: OpenTab[];
  activeNoteId: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onSelectTab: (tab: OpenTab) => void;
  onCloseTab: (tab: OpenTab) => void;
}

export function NoteTabsBar({
  tabs,
  activeNoteId,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onSelectTab,
  onCloseTab,
}: NoteTabsBarProps) {
  // Stay invisible for a single tab with no history, so the default layout is unchanged.
  if (tabs.length <= 1 && !canGoBack && !canGoForward) {
    return null;
  }

  return (
    <div className="note-tabs-bar" data-testid="note-tabs-bar">
      <div className="note-tabs-history">
        <button
          type="button"
          className="note-tab-nav"
          onClick={onBack}
          disabled={!canGoBack}
          title="Back (Alt+Left)"
          aria-label="Go back"
          data-testid="note-tab-back"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="note-tab-nav"
          onClick={onForward}
          disabled={!canGoForward}
          title="Forward (Alt+Right)"
          aria-label="Go forward"
          data-testid="note-tab-forward"
        >
          <ArrowRight size={14} />
        </button>
      </div>

      <div
        className="note-tabs-strip scroller"
        role="tablist"
        aria-label="Open notes"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeNoteId;
          const label = tab.title || "Untitled Note";
          return (
            <div
              key={tab.id}
              className={`note-tab${isActive ? " is-active" : ""}`}
              data-testid={`note-tab-${tab.id}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="note-tab-select"
                onClick={() => onSelectTab(tab)}
                title={label}
              >
                <span className="note-tab-dot" aria-hidden="true" />
                <span className="note-tab-label">{label}</span>
              </button>
              <button
                type="button"
                className="note-tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab);
                }}
                title={`Close ${label}`}
                aria-label={`Close ${label}`}
                data-testid={`close-tab-${tab.id}`}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
