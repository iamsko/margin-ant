import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Bold, Italic, Underline } from "lucide-react";
import { parseTitleStyle, PLAIN_TITLE, serializeTitleStyle, TITLE_COLOURS, type TitleStyle } from "../lib/titleStyle";
import "../styles/title-style.css";

/** The saved style of one note's title, and a way to change it. */
export function useTitleStyle(noteId: string | undefined, onError: (message: string) => void) {
  const [loaded, setLoaded] = useState<{ id?: string; style: TitleStyle }>({ style: PLAIN_TITLE });

  useEffect(() => {
    if (!noteId) return;
    let current = true;
    invoke<string>("get_title_style", { noteId })
      .then((raw) => { if (current) setLoaded({ id: noteId, style: parseTitleStyle(raw) }); })
      .catch(() => {});
    return () => { current = false; };
  }, [noteId]);

  // Never show one note's style on another while the next one is loading.
  const style = loaded.id === noteId ? loaded.style : PLAIN_TITLE;
  const change = (next: TitleStyle) => {
    if (!noteId) return;
    setLoaded({ id: noteId, style: next });
    invoke("set_title_style", { noteId, style: serializeTitleStyle(next) })
      .catch(() => onError("Could not save the title style"));
  };
  return [style, change] as const;
}

const TOGGLES = [
  { key: "bold", name: "Bold title", Icon: Bold },
  { key: "italic", name: "Italic title", Icon: Italic },
  { key: "underline", name: "Underlined title", Icon: Underline },
] as const;

export function TitleStyleMenu({ style, onChange }: { style: TitleStyle; onChange: (next: TitleStyle) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  return (
    <div className="title-style" ref={root} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <button type="button" className="title-style-button" aria-label="Title style" title="Title style"
        aria-expanded={open} data-testid="title-style" onClick={() => setOpen((was) => !was)}>Aa</button>
      {open && (
        <div className="title-style-panel" role="group" aria-label="Title style">
          <div className="title-style-row">
            {TOGGLES.map(({ key, name, Icon }) => (
              <button key={key} type="button" aria-label={name} title={name} aria-pressed={style[key]}
                data-testid={`title-${key}`} onClick={() => onChange({ ...style, [key]: !style[key] })}>
                <Icon size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
          <div className="title-style-row">
            {[{ id: "", name: "Normal" }, ...TITLE_COLOURS].map((colour) => (
              <button key={colour.id || "normal"} type="button" className="title-swatch" data-colour={colour.id}
                aria-label={`${colour.name} title`} title={colour.name} aria-pressed={style.colour === colour.id}
                data-testid={`title-colour-${colour.id || "normal"}`}
                onClick={() => onChange({ ...style, colour: colour.id })} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
