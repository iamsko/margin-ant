import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { discardCover, pickCoverFile, stageCoverAddress, stageCoverData, stageCoverFile } from "../lib/api";
import { clipboardCover, DEFAULT_FRAME, parseFrame, serializeFrame, type CoverFrame } from "../lib/coverFrame";
import type { ImportedMedia, Space, SpaceDraft } from "../types";
import { CoverEditor } from "./CoverEditor";
import { ModalDialog } from "./ModalDialog";
import { fileToBase64 } from "./timeUtils";
import "../styles/space-dialog.css";

const MAX_BYTES = 100 * 1024 * 1024;
const reason = (error: unknown) => (typeof error === "string" ? error : error instanceof Error ? error.message : "That did not work. Please try again.");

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

  const add = useCallback(async (copy: () => Promise<ImportedMedia | null>) => {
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
      setFrame(DEFAULT_FRAME);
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

  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    const data = event.clipboardData;
    const found = clipboardCover({ files: Array.from(data.files), html: data.getData("text/html"), text: data.getData("text/plain") });
    const typing = event.target instanceof HTMLInputElement && event.target.type === "text";
    // Ordinary text, including a link, still pastes into the name.
    if (!found || (typing && !data.files.length && found.kind === "address" && !data.getData("text/html"))) return;
    event.preventDefault();
    if (found.kind === "unsupported") {
      setError(`“${found.name}” cannot be a cover. Use a picture, a GIF, or an MP4 or WebM clip.`);
    } else if (found.kind === "address") {
      void add(() => stageCoverAddress(found.address));
    } else if (found.file.size > MAX_BYTES) {
      setError("That file is larger than 100 MB. Choose a shorter clip or a smaller picture.");
    } else {
      const file = found.file;
      // A screenshot arrives without a useful name, so take the ending from its type.
      const fileName = /\.[a-z0-9]+$/i.test(file.name) ? file.name : `pasted.${file.type.split("/")[1]}`;
      void add(async () => stageCoverData(fileName, await fileToBase64(file)));
    }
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
          onRemove={() => { discardAllBut(null); setCover(null); setFrame(DEFAULT_FRAME); setError(""); }}
        />
        {error ? <p className="cover-note" role="alert" data-testid="space-error">{error}</p> : null}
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
      </div>
    </ModalDialog>
  );
}
