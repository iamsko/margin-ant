// The Text panel: how the words in notes look. "Every note" sets each part (text, headings, bold words...) for all notes;
// "Selected words" gives a few words their own colour, size or font. Every change shows in the note straight away.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { Editor } from "@tiptap/react";
import { Italic, Underline, X } from "lucide-react";
import {
  COLOURS, DEFAULTS, effectivePart, fontCss, FONTS, FULL_WIDTH, isPlain, LOOKS, PARTS, PLAIN_LOOK, RANGES, setPart, shades, WORD_SIZES,
  type FontId, type PartId, type PartLook, type TextLook, type WordLook,
} from "../lib/textLook";
import { setTextLook, useTextLook } from "../lib/textLookStore";
import { relayoutPictures } from "../extensions/pictureFlow";
import { pickTheme, THEMES } from "../lib/themes";

const WEIGHTS: Record<number, string> = { 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi-bold", 700: "Bold", 800: "Extra bold", 900: "Heaviest" };
/** Clicking a choice must not take the selection away from the note. */
const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault();

/** The part of the note the cursor is in, so the panel opens on what the person is looking at. */
function partAtCursor(editor: Editor): PartId {
  for (const level of [1, 2, 3] as const) if (editor.isActive("heading", { level })) return `h${level}`;
  if (editor.isActive("link")) return "link";
  if (editor.isActive("bold")) return "bold";
  if (editor.isActive("italic")) return "italic";
  return editor.isActive("blockquote") ? "quote" : "text";
}

const watchScheme = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-scheme"] });
  return () => seen.disconnect();
};
const useTheme = () => useSyncExternalStore(watchScheme, () => document.documentElement.dataset.theme ?? "");
const useDark = () => useSyncExternalStore(watchScheme, () => document.documentElement.dataset.scheme === "dark");

function Colours({ value, label, onPick }: { value: string | null | undefined; label: string; onPick: (colour: string | undefined) => void }) {
  const own = value?.startsWith("#") ? value : "";
  return (
    <div className="tl-colours" role="group" aria-label={label}>
      <button type="button" className="tl-dot is-normal" aria-pressed={!value} aria-label="Normal colour" title="Normal"
        onMouseDown={keepSelection} onClick={() => onPick(undefined)} />
      {COLOURS.map((c) => (
        <button key={c.id} type="button" className="tl-dot" style={{ "--dot": `var(--tx-${c.id})` } as CSSProperties} aria-pressed={value === c.id}
          aria-label={c.name} title={c.name} onMouseDown={keepSelection} onClick={() => onPick(c.id)} data-testid={`tl-colour-${c.id}`} />
      ))}
      <label className="tl-dot is-any" data-on={own ? "" : undefined} style={own ? { "--dot": own } as CSSProperties : undefined} title="Any colour">
        <input type="color" aria-label="Any colour" value={own || "#d0693a"} onChange={(e) => onPick(e.target.value)} data-testid="tl-colour-any" />
      </label>
    </div>
  );
}

function Fonts({ value, normal, label, onPick }: { value: string | null | undefined; normal: string; label: string; onPick: (font: FontId | undefined) => void }) {
  return (
    <div className="tl-fonts" role="group" aria-label={label}>
      <button type="button" aria-pressed={!value} onMouseDown={keepSelection} onClick={() => onPick(undefined)}>{normal}</button>
      {FONTS.map((f) => (
        <button key={f.id} type="button" style={{ fontFamily: f.css }} aria-pressed={value === f.id}
          onMouseDown={keepSelection} onClick={() => onPick(f.id)} data-testid={`tl-font-${f.id}`}>{f.name}</button>
      ))}
    </div>
  );
}

function Slider({ name, value, range: [min, max], step, shown, onChange }: { name: string; value: number; range: readonly [number, number]; step: number; shown: string; onChange: (value: number) => void }) {
  return (
    <label className="tl-slider">
      <span>{name}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={shown} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{shown}</output>
    </label>
  );
}

function sample(look: TextLook, dark: boolean): CSSProperties {
  const head = effectivePart(look, "h2");
  const colour = head.colour ?? look.parts.text?.colour;
  return { fontFamily: fontCss(head.font), fontWeight: head.weight, color: colour && shades(colour)[dark ? "dark" : "light"] };
}

function EveryNote({ editor }: { editor: Editor }) {
  const look = useTextLook();
  const dark = useDark();
  const theme = useTheme();
  const [part, setPartId] = useState<PartId>(() => partAtCursor(editor));
  /** The look before a ready-made one, or a fresh start, replaced it. */
  const [before, setBefore] = useState<TextLook | null>(null);

  const change = (next: TextLook) => { setBefore(null); setTextLook(next); };
  const replace = (next: TextLook) => { setBefore(look); setTextLook(next); };
  const set = (choice: PartLook) => change(setPart(look, part, choice));

  const name = PARTS.find((p) => p.id === part)!.name;
  const now = effectivePart(look, part);
  const base = effectivePart(look, "text").size;
  const isText = part === "text";
  const pixels = isText ? now.size : now.size * base;
  const saved = JSON.stringify(look);

  return (
    <>
      <section>
        <h3>Ready-made</h3>
        <div className="tl-looks">
          {LOOKS.map((l) => (
            <button key={l.id} type="button" aria-pressed={JSON.stringify(l.look) === saved} onClick={() => replace(l.look)} data-testid={`tl-look-${l.id}`}>
              <b style={sample(l.look, dark)} aria-hidden="true">Aa</b>{l.name}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Change one part</h3>
        <div className="tl-parts" role="group" aria-label="Part of the note">
          {PARTS.map((p) => (
            <button key={p.id} type="button" aria-pressed={part === p.id} data-changed={look.parts[p.id] ? "" : undefined}
              onClick={() => setPartId(p.id)} data-testid={`tl-part-${p.id}`}>{p.name}</button>
          ))}
        </div>

        <h4>Colour</h4>
        <Colours value={look.parts[part]?.colour} label={`${name} colour`} onPick={(colour) => set({ colour })} />

        <Slider name="Size" value={Math.round(pixels * 2) / 2} step={0.5} shown={`${Math.round(pixels * 2) / 2}`}
          range={isText ? RANGES.text : [Math.ceil(base * RANGES.other[0]), Math.floor(base * RANGES.other[1])]}
          onChange={(px) => set({ size: isText ? px : px / base })} />
        <Slider name="Thickness" value={now.weight} step={100} range={RANGES.weight} shown={WEIGHTS[now.weight] ?? String(now.weight)} onChange={(weight) => set({ weight })} />

        <div className="tl-toggles">
          <button type="button" aria-pressed={now.italic} onClick={() => set({ italic: !now.italic })}><Italic size={14} aria-hidden="true" />Slanted</button>
          <button type="button" aria-pressed={now.underline} onClick={() => set({ underline: !now.underline })}><Underline size={14} aria-hidden="true" />Underlined</button>
        </div>

        <h4>Font</h4>
        <Fonts value={look.parts[part]?.font} normal={isText ? "Original" : "Automatic"} label={`${name} font`} onPick={(font) => set({ font })} />
      </section>

      <section>
        <h3>Spacing</h3>
        <Slider name="Lines" value={look.line ?? DEFAULTS.line} step={0.02} range={RANGES.line} shown={(look.line ?? DEFAULTS.line).toFixed(2)} onChange={(line) => change({ ...look, line })} />
        <Slider name="Letters" value={look.letters ?? DEFAULTS.letters} step={0.005} range={RANGES.letters} shown={`${Math.round((look.letters ?? 0) * 1000) / 10}%`} onChange={(letters) => change({ ...look, letters })} />
        <Slider name="Page width" value={look.width ?? DEFAULTS.width} step={2} range={RANGES.width} shown={(look.width ?? 0) >= FULL_WIDTH ? "Full" : String(look.width ?? DEFAULTS.width)} onChange={(width) => change({ ...look, width })} />
      </section>

      <section>
        <h3>App theme</h3>
        <div className="tl-themes">
          {THEMES.map((t) => (
            <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => pickTheme(t.id)} data-testid={`tl-theme-${t.id}`}
              style={{ "--paper": t.sample.paper, "--ink": t.sample.ink } as CSSProperties}><i aria-hidden="true">Aa</i>{t.name}</button>
          ))}
        </div>
      </section>

      <footer>
        {before
          ? <button type="button" onClick={() => change(before)} data-testid="tl-undo">Undo: bring my look back</button>
          : <>
            <button type="button" disabled={!look.parts[part]} onClick={() => replace({ ...look, parts: { ...look.parts, [part]: undefined } })} data-testid="tl-reset-part">Reset {name.toLowerCase()}</button>
            <button type="button" disabled={isPlain(look)} onClick={() => replace(PLAIN_LOOK)} data-testid="tl-reset">Reset everything</button>
          </>}
      </footer>
    </>
  );
}

function SelectedWords({ editor }: { editor: Editor }) {
  const has = editor.getAttributes("wordLook") as WordLook;
  const nothing = editor.state.selection.empty;
  const set = (change: WordLook) => editor.chain().setWordLook(change).run();
  return (
    <>
      <p className="tl-hint">{nothing ? "Nothing is selected, so this changes what you type next. Select words to change them." : "This changes only the words you selected."}</p>
      <section>
        <h4>Colour</h4>
        <Colours value={has.colour} label="Colour of the selected words" onPick={(colour) => set({ colour: colour ?? null })} />
        <h4>Size</h4>
        <div className="tl-parts" role="group" aria-label="Size of the selected words">
          {WORD_SIZES.map((s) => (
            <button key={s.name} type="button" aria-pressed={(has.size ?? null) === s.size} onMouseDown={keepSelection} onClick={() => set({ size: s.size })}
              data-testid={`tl-size-${s.name.toLowerCase()}`}>{s.name}</button>
          ))}
        </div>
        <h4>Font</h4>
        <Fonts value={has.font} normal="Normal" label="Font of the selected words" onPick={(font) => set({ font: font ?? null })} />
      </section>
      <footer>
        <button type="button" onMouseDown={keepSelection} onClick={() => editor.chain().clearWordLook().run()} data-testid="tl-clear">Back to normal</button>
      </footer>
    </>
  );
}

/** Pictures placed beside the text have to settle again when the text changes size. */
export function useSettlePictures(editor: Editor | null) {
  const look = useTextLook();
  useEffect(() => { if (editor && !editor.isDestroyed) relayoutPictures(editor.view); }, [editor, look]);
}

/** Give it a new render whenever the selection changes: "Selected words" shows the look of what is selected. */
export function TextLookPanel({ editor, canSelect, onClose }: { editor: Editor; canSelect: boolean; onClose: () => void }) {
  const [words, setWords] = useState(() => canSelect && !editor.state.selection.empty);
  const root = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number>();

  // The panel floats over the page, from the toolbar down to the footer.
  useLayoutEffect(() => {
    const pane = root.current?.closest<HTMLElement>(".editor-pane");
    if (!pane) return;
    const measure = () => setRoom(Math.max(180, pane.getBoundingClientRect().bottom - root.current!.getBoundingClientRect().top - 44));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(pane);
    return () => watch.disconnect();
  }, []);

  return (
    <div className="tl-panel" ref={root} role="dialog" aria-label="Text" style={{ maxHeight: room }} data-testid="text-look-panel"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); editor.commands.focus(); } }}>
      <header>
        <div className="tl-tabs" role="group" aria-label="What to change">
          <button type="button" aria-pressed={!words} onMouseDown={keepSelection} onClick={() => setWords(false)} data-testid="tl-tab-every">Every note</button>
          <button type="button" aria-pressed={words} disabled={!canSelect} title={canSelect ? undefined : "Switch to Rich to change selected words"}
            onMouseDown={keepSelection} onClick={() => setWords(true)} data-testid="tl-tab-words">Selected words</button>
        </div>
        <button type="button" className="tl-close" aria-label="Close" title="Close" onClick={onClose}><X size={15} /></button>
      </header>
      <div className="tl-body">{words && canSelect ? <SelectedWords editor={editor} /> : <EveryNote editor={editor} />}</div>
    </div>
  );
}
