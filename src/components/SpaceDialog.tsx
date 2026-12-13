import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { discardCover, pickCoverFile, stageCoverFile } from "../lib/api";
import { clipboardCover, DEFAULT_FRAME, parseFrame, serializeFrame, type CoverFrame } from "../lib/coverFrame";
import { readPainting, type Painting } from "../lib/paintings";
import { TEMPLATES } from "../lib/spaceTile";
import { TAB_COLORS, TAB_NAMES, type FolderLook, type FolderTab } from "../lib/folderLook";
import { lookOf, useFolderLooks } from "../lib/useFolderLooks";
import { SpaceArt } from "./SpaceArt";
import type { ImportedMedia, Space, SpaceDraft } from "../types";
import { CoverEditor } from "./CoverEditor";
import { ModalDialog } from "./ModalDialog";
import { PaintingShelf } from "./PaintingShelf";
import { reason, stagePasted } from "./coverStaging";
import "../styles/space-dialog.css";

interface Props {
  /** The space being changed, or null for a new one. */
  space: Space | null;
  onSave: (draft: SpaceDraft) => Promise<void>;
  onClose: () => void;
}

/** One box to name a space and give it a cover, for new spaces and existing ones. */
export function SpaceDialog({ space, onSave, onClose }: Props) {
  const [name, setName] = useState(space?.name ?? "");
  const [cover, setCover] = useState<{ path: string; url: string } | null>(
    space?.cover_path && space.cover_url ? { path: space.cover_path, url: space.cover_url } : null,
  );
  const [frame, setFrame] = useState<CoverFrame>(() => parseFrame(space?.cover_frame));
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dropping, setDropping] = useState(false);
  const [painting, setPainting] = useState<string | null>(null);
  const [template, setTemplate] = useState("blank");
  const looks = useFolderLooks();
  const [look, setLook] = useState<FolderLook | null>(null);
  // The saved look arrives a moment after the box opens; until it is changed here, follow it.
  const shown = look ?? lookOf(looks, space?.id);
  const change = (part: Partial<FolderLook>) => setLook({ ...shown, ...part });
  // Covers copied in while this box is open. Whatever is not saved is thrown away.
  const staged = useRef(new Set<string>());
  const request = useRef(0);
  const open = useRef(true);
  const nameBox = useRef<HTMLInputElement>(null);

  // The box opens after the page is drawn, so the browser's own autofocus comes too early.
  useEffect(() => { nameBox.current?.focus(); }, []);

  const discardAllBut = useCallback((keep: string | null) => {
    for (const path of staged.current) if (path !== keep) void discardCover(path).catch(() => {});
    staged.current = new Set(keep ? [keep] : []);
  }, []);

  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const add = useCallback(async (
    copy: () => Promise<ImportedMedia | null>,
    startFrame: CoverFrame = DEFAULT_FRAME,
    fromPainting: string | null = null,
  ) => {
    const mine = ++request.current;
    setError("");
    setBusy(true);
    try {
      const media = await copy();
      if (!media) return;
      // Closed or replaced by a later choice while this one was being copied.
      if (!open.current || mine !== request.current) {
        void discardCover(media.media_path).catch(() => {});
        return;
      }
      staged.current.add(media.media_path);
      discardAllBut(media.media_path);
      setCover({ path: media.media_path, url: media.media_url });
      setFrame(startFrame);
      setPainting(fromPainting);
    } catch (problem) {
      if (open.current && mine === request.current) setError(reason(problem));
    } finally {
      if (open.current && mine === request.current) setBusy(false);
    }
  }, [discardAllBut]);

  const choose = () => void add(async () => {
    const path = await pickCoverFile();
    return path ? stageCoverFile(path) : null;
  });

  const choosePainting = (picked: Painting) => void add(
    async () => stagePasted({ kind: "file", file: await readPainting(picked) }),
    picked.frame,
    picked.id,
  );

  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    const data = event.clipboardData;
    const found = clipboardCover({ files: Array.from(data.files), html: data.getData("text/html"), text: data.getData("text/plain") });
    const typing = event.target instanceof HTMLInputElement && event.target.type === "text";
    // Ordinary text, including a link, still pastes into the name.
    if (!found || (typing && !data.files.length && found.kind === "address" && !data.getData("text/html"))) return;
    event.preventDefault();
    void add(() => stagePasted(found));
  };

  // Files dropped on the window arrive through the app, not through the page.
  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") setDropping(payload.paths.length > 0);
      else if (payload.type === "leave") setDropping(false);
      else if (payload.type === "drop") {
        setDropping(false);
        const path = payload.paths[0];
        if (path) void add(() => stageCoverFile(path));
      }
    }).then((unlisten) => (gone ? unlisten() : (stop = unlisten)));
    return () => { gone = true; stop?.(); };
  }, [add]);

  const close = () => {
    open.current = false;
    discardAllBut(null);
    onClose();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave({
        id: space?.id,
        name: name.trim(),
        coverPath: cover?.path ?? null,
        coverFrame: cover ? serializeFrame(frame) : null,
        folders: space ? undefined : TEMPLATES.find((t) => t.id === template)?.folders,
        look: look ?? undefined,
      });
      open.current = false;
      discardAllBut(cover?.path ?? null);
      onClose();
    } catch (problem) {
      setError(reason(problem));
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      title={space ? "Edit space" : "New space"}
      onClose={close}
      testId="space-dialog"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={close} data-testid="space-cancel">Cancel</button>
          <button type="submit" form="space-form" className="btn-primary" disabled={!name.trim() || busy || saving} data-testid="space-save">
            {space ? "Save changes" : "Create space"}
          </button>
        </>
      }
    >
      <div className="space-editor" onPaste={paste} data-shape={shown.shape}>
        <CoverEditor
          url={cover?.url ?? null}
          frame={frame}
          onFrame={setFrame}
          busy={busy}
          dropping={dropping}
          onChoose={choose}
          onRemove={() => { discardAllBut(null); setCover(null); setFrame(DEFAULT_FRAME); setPainting(null); setError(""); }}
        />
        {error ? <p className="cover-note" role="alert" data-testid="space-error">{error}</p> : null}
        <PaintingShelf chosen={painting} onChoose={choosePainting} />
        <section className="folder-options" aria-label="How the space looks in the library">
          <span className="folder-preview" aria-hidden="true">
            <SpaceArt
              space={{
                id: space?.id ?? "new",
                name: name.trim() || "Untitled",
                cover_path: cover?.path ?? null,
                cover_url: cover?.url ?? null,
                cover_frame: cover ? serializeFrame(frame) : null,
                big: false,
                stack_id: null,
                archived: false,
                sort_order: 0,
                created_at: "",
                updated_at: "",
              }}
              playing={false}
              look={shown}
            />
          </span>
          <div className="folder-controls">
            <div className="folder-seg" role="radiogroup" aria-label="Shape">
              {(["folder", "square"] as const).map((shape) => (
                <button key={shape} type="button" role="radio" aria-checked={shown.shape === shape} onClick={() => change({ shape })} data-testid={`folder-shape-${shape}`}>
                  {shape === "folder" ? "Folder" : "Square"}
                </button>
              ))}
            </div>
            <div className="folder-swatches" role="radiogroup" aria-label="Folder colour" aria-disabled={shown.shape === "square" || undefined}>
              {(["match", ...Object.keys(TAB_COLORS)] as FolderTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="radio"
                  aria-checked={shown.tab === tab}
                  aria-label={TAB_NAMES[tab]}
                  title={TAB_NAMES[tab]}
                  data-tab={tab}
                  disabled={shown.shape === "square"}
                  style={tab === "match" ? undefined : { background: TAB_COLORS[tab as Exclude<FolderTab, "match">] }}
                  onClick={() => change({ tab })}
                />
              ))}
            </div>
            <div className="folder-toggles">
              <label><input type="checkbox" checked={shown.paper} disabled={shown.shape === "square"} onChange={(event) => change({ paper: event.target.checked })} /> Paper inside</label>
              <label><input type="checkbox" checked={shown.label} disabled={shown.shape === "square"} onChange={(event) => change({ label: event.target.checked })} /> Name on the front</label>
            </div>
          </div>
        </section>
        <form id="space-form" onSubmit={save}>
          <input
            className="space-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Name this space"
            aria-label="Space name"
            ref={nameBox}
            maxLength={120}
            data-testid="space-name"
          />
        </form>
        {!space && (
          <div className="space-template" role="radiogroup" aria-label="Start with">
            {TEMPLATES.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={template === t.id} onClick={() => setTemplate(t.id)}
                title={t.folders.length ? `Starts with ${t.folders.join(", ")}` : "Starts empty"}>
                {t.name}
              </button>
            ))}
            <small>{TEMPLATES.find((t) => t.id === template)?.folders.join(" · ") || "Starts empty"}</small>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
