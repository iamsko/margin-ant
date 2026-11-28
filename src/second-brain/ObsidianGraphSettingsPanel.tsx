import { confirmRemoval } from "../components/HoldDelete";
import { useId, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Play,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type { ObsidianColorGroup, ObsidianGraphSettings } from "./types";
import "./graph.css";

export interface ObsidianGraphSettingsPanelProps {
  open: boolean;
  settings: ObsidianGraphSettings;
  isAnimating: boolean;
  onChange: (next: ObsidianGraphSettings) => void;
  onReset: () => void;
  onToggleAnimate: () => void;
  onClose: () => void;
}

const STUDIO_GROUP_SWATCHES = [
  "#e6c894",
  "#7aa2f7",
  "#9ece6a",
  "#b49bf8",
  "#e09f67",
  "#8bd5ca",
  "#d9829b",
  "#c0caf5",
] as const;

type SectionKey = "filters" | "groups" | "display" | "forces";

function sliderPercentage(value: number, min: number, max: number): string {
  const pct = ((value - min) / Math.max(0.0001, max - min)) * 100;
  return `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`;
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
}

function ToggleRow({ label, checked, onToggle }: ToggleRowProps) {
  const id = useId();
  return (
    <div className="sb-graph-toggle-row">
      <label htmlFor={id} className="sb-graph-toggle-label">
        {label}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        className="sb-graph-switch"
        onClick={() => onToggle(!checked)}
      >
        <span className="sb-graph-switch-thumb" />
      </button>
    </div>
  );
}

interface RangeRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (value: number) => void;
}

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
}: RangeRowProps) {
  const id = useId();
  return (
    <div className="sb-graph-slider-field">
      <div className="sb-graph-slider-head">
        <label htmlFor={id} className="sb-graph-slider-label">
          {label}
        </label>
        <span className="sb-graph-slider-value">{displayValue}</span>
      </div>
      <input
        id={id}
        type="range"
        className="sb-graph-range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          ["--slider-pct" as string]: sliderPercentage(value, min, max),
        }}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}

export function ObsidianGraphSettingsPanel({
  open,
  settings,
  isAnimating,
  onChange,
  onReset,
  onToggleAnimate,
  onClose,
}: ObsidianGraphSettingsPanelProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    filters: true,
    groups: true,
    display: true,
    forces: false,
  });

  if (!open) return null;

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const patch = (partial: Partial<ObsidianGraphSettings>) => {
    onChange({ ...settings, ...partial });
  };

  const insertSyntaxPrefix = (prefix: string) => {
    const curr = settings.searchQuery.trim();
    const next = curr ? `${curr} ${prefix}` : prefix;
    patch({ searchQuery: next });
    requestAnimationFrame(() => {
      const el = searchInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  const updateGroup = (index: number, partial: Partial<ObsidianColorGroup>) => {
    const nextGroups = settings.groups.map((grp, i) =>
      i === index ? { ...grp, ...partial } : grp
    );
    patch({ groups: nextGroups });
  };

  const moveGroup = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= settings.groups.length) return;
    const nextGroups = [...settings.groups];
    const tmp = nextGroups[index];
    nextGroups[index] = nextGroups[target];
    nextGroups[target] = tmp;
    patch({ groups: nextGroups });
  };

  const removeGroup = async (index: number) => {
    if(!await confirmRemoval("Delete group?"))return;
    patch({ groups: settings.groups.filter((_, i) => i !== index) });
  };

  const addGroup = () => {
    const color =
      STUDIO_GROUP_SWATCHES[settings.groups.length % STUDIO_GROUP_SWATCHES.length];
    const newGroup: ObsidianColorGroup = {
      id: `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      query: "",
      color,
    };
    patch({ groups: [...settings.groups, newGroup] });
  };

  return (
    <aside
      className="sb-graph-settings-panel"
      aria-label="Obsidian Graph Settings"
    >
      {/* Header */}
      <div className="sb-graph-settings-header">
        <div className="sb-graph-settings-title">
          <SlidersHorizontal size={13} strokeWidth={1.9} />
          <span>Graph View</span>
        </div>
        <div className="sb-graph-settings-actions">
          <button
            type="button"
            className="sb-graph-icon-btn"
            title="Reset graph settings to defaults"
            aria-label="Reset graph settings to defaults"
            onClick={onReset}
          >
            <RotateCcw size={13.5} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            className="sb-graph-icon-btn"
            title="Close graph settings"
            aria-label="Close graph settings"
            onClick={onClose}
          >
            <X size={14.5} strokeWidth={1.85} />
          </button>
        </div>
      </div>

      {/* Scrollable Sections */}
      <div className="sb-graph-settings-body">
        {/* 1. FILTERS */}
        <section className="sb-graph-section" data-open={openSections.filters}>
          <button
            type="button"
            className="sb-graph-section-trigger"
            aria-expanded={openSections.filters}
            onClick={() => toggleSection("filters")}
          >
            <span className="sb-graph-section-trigger-left">
              <ChevronDown
                size={13.5}
                strokeWidth={2}
                className="sb-graph-section-chevron"
              />
              <span>Filters</span>
            </span>
          </button>

          {openSections.filters && (
            <div className="sb-graph-section-content">
              <div className="sb-graph-search-box">
                <Search
                  size={13}
                  strokeWidth={1.85}
                  className="sb-graph-search-icon"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="sb-graph-search-input"
                  placeholder="Search files..."
                  aria-label="Filter graph nodes"
                  value={settings.searchQuery}
                  onChange={(e) => patch({ searchQuery: e.target.value })}
                />
                {settings.searchQuery.length > 0 && (
                  <button
                    type="button"
                    className="sb-graph-search-clear"
                    title="Clear search filter"
                    aria-label="Clear search filter"
                    onClick={() => patch({ searchQuery: "" })}
                  >
                    <X size={12} strokeWidth={2} />
                  </button>
                )}
              </div>

              <div className="sb-graph-syntax-hints">
                <button
                  type="button"
                  className="sb-graph-syntax-chip"
                  onClick={() => insertSyntaxPrefix("tag:#")}
                >
                  tag:#
                </button>
                <button
                  type="button"
                  className="sb-graph-syntax-chip"
                  onClick={() => insertSyntaxPrefix("path:")}
                >
                  path:
                </button>
                <button
                  type="button"
                  className="sb-graph-syntax-chip"
                  onClick={() => insertSyntaxPrefix("file:")}
                >
                  file:
                </button>
              </div>

              <ToggleRow
                label="Tags"
                checked={settings.showTags}
                onToggle={(next) => patch({ showTags: next })}
              />
              <ToggleRow
                label="Attachments"
                checked={settings.showAttachments}
                onToggle={(next) => patch({ showAttachments: next })}
              />
              <ToggleRow
                label="Existing files only"
                checked={settings.existingFilesOnly}
                onToggle={(next) => patch({ existingFilesOnly: next })}
              />
              <ToggleRow
                label="Orphans"
                checked={settings.showOrphans}
                onToggle={(next) => patch({ showOrphans: next })}
              />
              <ToggleRow
                label="Local graph"
                checked={settings.localGraphEnabled}
                onToggle={(next) => patch({ localGraphEnabled: next })}
              />

              {settings.localGraphEnabled && (
                <RangeRow
                  label="Neighborhood depth"
                  value={settings.localGraphDepth}
                  min={1}
                  max={5}
                  step={1}
                  displayValue={`${settings.localGraphDepth} ${
                    settings.localGraphDepth === 1 ? "hop" : "hops"
                  }`}
                  onChange={(val) =>
                    patch({ localGraphDepth: Math.round(val) })
                  }
                />
              )}
            </div>
          )}
        </section>

        {/* 2. GROUPS */}
        <section className="sb-graph-section" data-open={openSections.groups}>
          <button
            type="button"
            className="sb-graph-section-trigger"
            aria-expanded={openSections.groups}
            onClick={() => toggleSection("groups")}
          >
            <span className="sb-graph-section-trigger-left">
              <ChevronDown
                size={13.5}
                strokeWidth={2}
                className="sb-graph-section-chevron"
              />
              <span>Groups</span>
            </span>
            <span className="sb-graph-section-badge">
              {settings.groups.length}
            </span>
          </button>

          {openSections.groups && (
            <div className="sb-graph-section-content">
              <div className="sb-graph-groups-list">
                {settings.groups.length === 0 ? (
                  <div className="sb-graph-groups-empty">
                    Color nodes matching a tag, folder path, or filename.
                  </div>
                ) : (
                  settings.groups.map((grp, idx) => (
                    <div key={grp.id} className="sb-graph-group-row">
                      <label
                        className="sb-graph-swatch-wrap"
                        style={{ backgroundColor: grp.color }}
                        title="Choose group color"
                      >
                        <input
                          type="color"
                          className="sb-graph-color-input"
                          aria-label={`Color for group ${idx + 1}`}
                          value={grp.color}
                          onChange={(e) =>
                            updateGroup(idx, { color: e.target.value })
                          }
                        />
                      </label>

                      <input
                        type="text"
                        className="sb-graph-group-query"
                        placeholder="tag:#moc or path:Folder"
                        aria-label={`Query for group ${idx + 1}`}
                        value={grp.query}
                        onChange={(e) =>
                          updateGroup(idx, { query: e.target.value })
                        }
                      />

                      <div className="sb-graph-group-btns">
                        <button
                          type="button"
                          className="sb-graph-group-btn"
                          title="Move group up"
                          aria-label="Move group up"
                          disabled={idx === 0}
                          onClick={() => moveGroup(idx, -1)}
                        >
                          <ChevronUp size={13} strokeWidth={1.9} />
                        </button>
                        <button
                          type="button"
                          className="sb-graph-group-btn"
                          title="Move group down"
                          aria-label="Move group down"
                          disabled={idx === settings.groups.length - 1}
                          onClick={() => moveGroup(idx, 1)}
                        >
                          <ChevronDown size={13} strokeWidth={1.9} />
                        </button>
                        <button
                          type="button"
                          className="sb-graph-group-btn is-delete"
                          title="Delete group"
                          aria-label="Delete group"
                          onClick={() => removeGroup(idx)}
                        >
                          <Trash2 size={12.5} strokeWidth={1.85} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <button
                type="button"
                className="sb-graph-add-group-btn"
                onClick={addGroup}
              >
                <Plus size={13.5} strokeWidth={2} />
                <span>New group</span>
              </button>
            </div>
          )}
        </section>

        {/* 3. DISPLAY */}
        <section className="sb-graph-section" data-open={openSections.display}>
          <button
            type="button"
            className="sb-graph-section-trigger"
            aria-expanded={openSections.display}
            onClick={() => toggleSection("display")}
          >
            <span className="sb-graph-section-trigger-left">
              <ChevronDown
                size={13.5}
                strokeWidth={2}
                className="sb-graph-section-chevron"
              />
              <span>Display</span>
            </span>
          </button>

          {openSections.display && (
            <div className="sb-graph-section-content">
              <ToggleRow
                label="Arrows"
                checked={settings.showArrows}
                onToggle={(next) => patch({ showArrows: next })}
              />

              <RangeRow
                label="Text fade threshold"
                value={settings.textFadeThreshold}
                min={-3}
                max={3}
                step={0.1}
                displayValue={settings.textFadeThreshold.toFixed(1)}
                onChange={(val) => patch({ textFadeThreshold: val })}
              />

              <RangeRow
                label="Node size"
                value={settings.nodeSizeMultiplier}
                min={0.4}
                max={2.5}
                step={0.05}
                displayValue={`${settings.nodeSizeMultiplier.toFixed(2)}×`}
                onChange={(val) => patch({ nodeSizeMultiplier: val })}
              />

              <RangeRow
                label="Link thickness"
                value={settings.linkThicknessMultiplier}
                min={0.4}
                max={2.5}
                step={0.05}
                displayValue={`${settings.linkThicknessMultiplier.toFixed(2)}×`}
                onChange={(val) => patch({ linkThicknessMultiplier: val })}
              />

              <button
                type="button"
                className="sb-graph-animate-btn"
                data-animating={isAnimating ? "true" : "false"}
                onClick={onToggleAnimate}
              >
                {isAnimating ? (
                  <>
                    <Square size={12.5} strokeWidth={2} />
                    <span>Stop timelapse</span>
                  </>
                ) : (
                  <>
                    <Play size={13} strokeWidth={2} />
                    <span>Animate</span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* 4. FORCES */}
        <section className="sb-graph-section" data-open={openSections.forces}>
          <button
            type="button"
            className="sb-graph-section-trigger"
            aria-expanded={openSections.forces}
            onClick={() => toggleSection("forces")}
          >
            <span className="sb-graph-section-trigger-left">
              <ChevronDown
                size={13.5}
                strokeWidth={2}
                className="sb-graph-section-chevron"
              />
              <span>Forces</span>
            </span>
          </button>

          {openSections.forces && (
            <div className="sb-graph-section-content">
              <RangeRow
                label="Center force"
                value={settings.centerForce}
                min={0.05}
                max={1.5}
                step={0.05}
                displayValue={settings.centerForce.toFixed(2)}
                onChange={(val) => patch({ centerForce: val })}
              />

              <RangeRow
                label="Repel force"
                value={settings.repelForce}
                min={20}
                max={500}
                step={5}
                displayValue={`${Math.round(settings.repelForce)}`}
                onChange={(val) => patch({ repelForce: val })}
              />

              <RangeRow
                label="Link force"
                value={settings.linkForce}
                min={0.05}
                max={1.5}
                step={0.05}
                displayValue={settings.linkForce.toFixed(2)}
                onChange={(val) => patch({ linkForce: val })}
              />

              <RangeRow
                label="Link distance"
                value={settings.linkDistance}
                min={30}
                max={300}
                step={5}
                displayValue={`${Math.round(settings.linkDistance)}px`}
                onChange={(val) => patch({ linkDistance: val })}
              />
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
