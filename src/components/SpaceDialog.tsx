import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { discardCover, pickCoverFile, stageCoverFile } from "../lib/api";
import { clipboardCover, DEFAULT_FRAME, parseFrame, serializeFrame, type CoverFrame } from "../lib/coverFrame";
import { readPainting, type Painting } from "../lib/paintings";
import { TEMPLATES } from "../lib/spaceTile";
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
      <div className="space-editor" onPaste={paste}>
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
