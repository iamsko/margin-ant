import { AppSelect } from "../components/AppSelect";
import { HoldDelete } from "../components/HoldDelete";
import { useEffect, useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { ModalDialog } from "../components/ModalDialog";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { deleteBook, updateBook, type Book } from "./books";

interface Props {
  book: Book;
  onClose: () => void;
  onSave: (book: Book) => void;
  onDelete: () => void;
}

export function BookDetailsDialog({ book, onClose, onSave, onDelete }: Props) {
  const formId = useId();
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  const [description, setDescription] = useState(book.description);
  const [rating, setRating] = useState(book.rating);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<Promise<boolean> | null>(null);
  const failedWrite = useRef<(() => Promise<void>) | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmDelete) cancelButton.current?.focus();
    else titleInput.current?.focus();
    const shortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing) return;
      if (!form.current?.closest("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      if (!confirmDelete && !event.repeat && !pending.current) form.current.requestSubmit();
    };
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [confirmDelete]);

  function write(operation: () => Promise<void>) {
    if (pending.current) return pending.current;
    failedWrite.current = null;
    setBusy(true);
    setError("");
    const task = Promise.resolve().then(operation).then(() => true).catch(cause => {
      failedWrite.current = operation;
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }).finally(() => {
      pending.current = null;
      setBusy(false);
    });
    pending.current = task;
    return task;
  }

  useWindowCloseSave(retry => {
    if (pending.current) return pending.current;
    if (!failedWrite.current) return true;
    return retry ? write(failedWrite.current) : false;
  });

  function submit() {
    if (pending.current) return;
    if (!confirmDelete && !title.trim()) {
      setError("Enter a book title before saving.");
      titleInput.current?.focus();
      return;
    }
    void write(async () => {
      if (confirmDelete) {
        await deleteBook(book.id);
        onDelete();
      } else {
        onSave(await updateBook(book.id, {
          title: title.trim(), author: author.trim(), description: description.trim(), rating,
        }));
      }
    });
  }

  return <ModalDialog open onClose={onClose} dismissible={!busy} title={confirmDelete ? "Remove this book?" : "Book details"}
    testId="reading-edit-dialog" footer={<>
      {!confirmDelete && <button type="button" className="shelf-remove" title="Remove book" aria-label="Remove book"
        disabled={busy} data-testid="reading-delete" onClick={() => { setConfirmDelete(true); setError(""); }}>
        <Trash2 size={15} />
      </button>}
      <button ref={cancelButton} className="btn-secondary" type="button" disabled={busy} onClick={() => {
        if (!confirmDelete) { onClose(); return; }
        failedWrite.current = null;
        setConfirmDelete(false); setError("");
      }}>Cancel</button>
      {confirmDelete ? <HoldDelete testId="reading-delete-confirm" disabled={busy} onComplete={submit}/> :
        <button type="submit" form={formId} className="btn-primary" data-testid="reading-save" disabled={busy}>{busy?"Saving…":"Save details"}</button>}
    </>}>
    <form id={formId} ref={form} className="shelf-details" aria-busy={busy}
      onChange={() => { failedWrite.current = null; }}
      onSubmit={e => { e.preventDefault(); if(!confirmDelete)submit(); }}>
      {confirmDelete ? <p>Remove “{book.title}” and its saved highlights, bookmarks, and reading progress from your vault? Your original file stays on your computer.</p> : <>
        <label>Title<input ref={titleInput} value={title} readOnly={busy} onChange={e => setTitle(e.target.value)} required data-testid="reading-title" /></label>
        <label>Author<input value={author} readOnly={busy} onChange={e => setAuthor(e.target.value)} placeholder="Author name" data-testid="reading-author" /></label>
        <label>Description<textarea value={description} readOnly={busy} onChange={e => setDescription(e.target.value)}
          rows={4} placeholder="Add a short description" data-testid="reading-description" /></label>
        <div className="shelf-details-meta">
          <label>Your rating<AppSelect value={rating} disabled={busy} data-testid="reading-rating" onChange={e => setRating(Number(e.target.value))}>
            <option value={0}>Unrated</option>
            {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} {n === 1 ? "star" : "stars"}</option>)}
          </AppSelect></label>
          <div className="shelf-original"><span>Imported file</span><span dir="auto" title={book.fileName}>{book.fileName}</span></div>
        </div>
      </>}
      {error && <p role="alert" className="shelf-error">{error}</p>}
    </form>
  </ModalDialog>;
}
