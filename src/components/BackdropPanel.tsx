// Settings > Appearance, for the "Your picture" theme: bring in a picture or video, and go back to
// earlier and saved ones. How it looks is set in BackdropCustomizer.tsx, which stays open in every room.
import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ImagePlus, Plus, SlidersHorizontal, X } from "lucide-react";
import { currentBackdrop, linksFrom, savedOnScreen } from "../lib/backdrop";
import { addFromFile, addFromLink, addFromPath, forgetBackdrop, forgetSaved, nameSaved, openSaved, saveLook, setBench, showBackdrop, useBackdrops, useBench } from "../lib/backdropStore";
import { pickBackdropFile } from "../lib/api";
import { reason } from "./coverStaging";

export function BackdropPanel() {
  const shelf = useBackdrops();
  const item = currentBackdrop(shelf);
  const bench = useBench();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [over, setOver] = useState(false);
  const [link, setLink] = useState("");
  const working = useRef(false);
  const root = useRef<HTMLElement>(null);
  // It opens above the themes, so bring it into view when the theme was picked further down.
  // A moment later, because the browser first scrolls to the theme that was clicked.
  useEffect(() => {
    const timer = window.setTimeout(() => root.current?.scrollIntoView({ block: "nearest" }), 80);
    return () => window.clearTimeout(timer);
  }, []);

  /** Tries each way of getting the file until one works, and tells the person why if none does. */
  async function bring(ways: (() => Promise<void>)[]) {
    if (working.current || !ways.length) return;
    working.current = true;
    setBusy(true);
    setProblem("");
    let why = "";
    for (const way of ways) {
      try { await way(); why = ""; setLink(""); break; } catch (error) { why ||= reason(error); }
    }
    setProblem(why);
    working.current = false;
    setBusy(false);
  }
  const latest = useRef(bring);
  latest.current = bring;

  useEffect(() => {
    const usable = (files: Iterable<File>) => [...files].filter((f) => /^(image|video)\//.test(f.type)).slice(0, 1).map((f) => () => addFromFile(f));
    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data) return;
      const ways = [...linksFrom({ text: data.getData("text/plain"), html: data.getData("text/html") }).map((l) => () => addFromLink(l)), ...usable(data.files)];
      if (!ways.length) return;
      event.preventDefault();
      void latest.current(ways);
    };
    window.addEventListener("paste", paste);
    let stop: (() => void) | undefined, gone = false;
    // The desktop app reports dropped files itself; a browser hands them to the page.
    const drag = (event: DragEvent) => {
      event.preventDefault();
      setOver(event.type === "dragover");
      if (event.type === "drop" && event.dataTransfer) void latest.current(usable(event.dataTransfer.files));
    };
    const kinds = ["dragover", "dragleave", "drop"] as const;
    if (isTauri()) {
      void getCurrentWebview().onDragDropEvent(({ payload }) => {
        setOver(payload.type === "enter" || payload.type === "over");
        if (payload.type === "drop" && payload.paths[0]) void latest.current([() => addFromPath(payload.paths[0])]);
      }).then((off) => (gone ? off() : (stop = off)));
    } else kinds.forEach((kind) => window.addEventListener(kind, drag));
    return () => {
      gone = true;
      stop?.();
      window.removeEventListener("paste", paste);
      kinds.forEach((kind) => window.removeEventListener(kind, drag));
    };
  }, []);

  const choose = async () => {
    const path = await pickBackdropFile().catch(() => null);
    if (path) void bring([() => addFromPath(path)]);
  };

  return (
    <section className="bdp" ref={root} aria-label="Your picture" data-over={over || undefined}>
      <div className="bdp-add">
        <button type="button" className="bdp-choose" onClick={() => void choose()} disabled={busy} data-testid="backdrop-choose"><ImagePlus size={16} aria-hidden="true" />Choose a file</button>
        <form onSubmit={(e) => { e.preventDefault(); const [first] = linksFrom({ text: link, html: "" }); if (first) void bring([() => addFromLink(first)]); else setProblem("That is not a link. Copy it again and paste it here."); }}>
          <input type="text" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} disabled={busy} aria-label="Link to a picture or video"
            placeholder="Paste a picture, or a link from Pinterest" spellCheck={false} data-testid="backdrop-link" />
          {link.trim() ? <button type="submit" disabled={busy}>Use link</button> : null}
        </form>
      </div>
      <p className="bdp-say" role="status" data-problem={problem ? "" : undefined}>
        {busy ? "Getting it in full quality…" : problem || "You can also drop a picture or video anywhere here."}
      </p>

      {shelf.items.some((i) => !i.hidden) ? <ul className="bdp-shelf" aria-label="Your pictures">
        {shelf.items.filter((i) => !i.hidden).map((i, n) => (
          <li key={i.id} data-on={i.id === shelf.current || undefined}>
            <button type="button" aria-pressed={i.id === shelf.current} aria-label={`Picture ${n + 1}`} onClick={() => showBackdrop(i.id)} style={{ backgroundImage: `url("${i.thumb}")` }} />
            <button type="button" className="bdp-remove" aria-label={`Remove picture ${n + 1}`} title="Remove" onClick={() => forgetBackdrop(i.id)}><X size={12} /></button>
          </li>
        ))}
      </ul> : null}

      {item ? <>
        <SavedOnes />
        <button type="button" className="bdp-customize" aria-expanded={bench.open} onClick={() => setBench({ open: !bench.open })} data-testid="backdrop-customize">
          <SlidersHorizontal size={16} aria-hidden="true" />{bench.open ? "Close the controls" : "Customize"}
        </button>
      </> : null}
    </section>
  );
}

/** Saved ones: each brings back a picture together with its whole look. Click a name to change it. */
export function SavedOnes() {
  const shelf = useBackdrops();
  const [naming, setNaming] = useState<string | null>(null);
  const on = savedOnScreen(shelf);
  const finish = (id: string, name: string) => { nameSaved(id, name); setNaming(null); };
  return (
    <ul className="bdp-saved" aria-label="Saved">
      {shelf.saved.map((s) => {
        const thumb = shelf.items.find((i) => i.id === s.item)?.thumb;
        return (
          <li key={s.id} data-on={s === on || undefined}>
            <button type="button" className="bdp-open" aria-label={`Use ${s.name}`} aria-pressed={s === on} onClick={() => openSaved(s.id)}
              style={{ backgroundImage: `url("${thumb}")` }} data-testid="backdrop-saved" />
            {naming === s.id
              ? <input autoFocus defaultValue={s.name} maxLength={40} aria-label="Name" onFocus={(e) => e.target.select()} onBlur={(e) => finish(s.id, e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") finish(s.id, e.currentTarget.value); if (e.key === "Escape") setNaming(null); }} />
              : <button type="button" className="bdp-name" title="Rename" onClick={() => setNaming(s.id)}>{s.name}</button>}
            <button type="button" className="bdp-remove" aria-label={`Remove ${s.name}`} title="Remove" onClick={() => forgetSaved(s.id)}><X size={12} /></button>
          </li>
        );
      })}
      <li>
        <button type="button" className="bdp-open is-new" disabled={!!on} onClick={() => saveLook("")} data-testid="backdrop-save"><Plus size={18} aria-hidden="true" /></button>
        <span className="bdp-name">{on ? "Saved" : "Save this one"}</span>
      </li>
    </ul>
  );
}
