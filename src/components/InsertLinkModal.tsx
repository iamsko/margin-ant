import { useEffect, useState, type FormEvent } from "react";
import { ModalDialog } from "./ModalDialog";

export type InsertLinkMode = "card" | "inline";

interface InsertLinkModalProps {
  open: boolean;
  initialUrl?: string;
  editingInline?: boolean;
  onSubmit: (url: string, mode: InsertLinkMode) => void;
  onRemoveInline?: () => void;
  onClose: () => void;
}

export function InsertLinkModal({
  open,
  initialUrl = "",
  editingInline = false,
  onSubmit,
  onRemoveInline,
  onClose,
}: InsertLinkModalProps) {
  const [url, setUrl] = useState(initialUrl);
  const [mode, setMode] = useState<InsertLinkMode>(editingInline ? "inline" : "card");

  useEffect(() => {
    if (open) {
      setUrl(initialUrl);
      setMode(editingInline ? "inline" : "card");
    }
  }, [open, initialUrl, editingInline]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    onSubmit(trimmed, mode);
  };

  return (
    <ModalDialog
      open={open}
      title={editingInline ? "Edit Link" : "Insert Link"}
      onClose={onClose}
      testId="link-modal"
      footer={
        <>
          {editingInline && onRemoveInline ? (
            <button
              type="button"
              className="btn-secondary dialog-footer-secondary-left"
              onClick={onRemoveInline}
              data-testid="link-remove-btn"
            >
              Remove Link
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            data-testid="link-cancel-btn"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="insert-link-form"
            className="btn-primary"
            disabled={!url.trim()}
            data-testid="link-submit-btn"
          >
            {mode === "card" ? "Insert Link Card" : "Apply Link"}
          </button>
        </>
      }
    >
      <form
        id="insert-link-form"
        onSubmit={handleSubmit}
        className="dialog-form-stack"
      >
        <div className="form-field">
          <label className="form-label" htmlFor="insert-link-url">
            URL
          </label>
          <input
            id="insert-link-url"
            className="form-input"
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com"
            autoFocus
            data-testid="link-url-input"
          />
        </div>

        {!editingInline ? (
          <div className="form-field">
            <span className="form-label">Display Style</span>
            <div className="search-scope-toggle" role="group" aria-label="Link display style">
              <button
                type="button"
                className={`search-scope-btn${mode === "card" ? " is-active" : ""}`}
                onClick={() => setMode("card")}
                data-testid="link-mode-card"
              >
                Link Card
              </button>
              <button
                type="button"
                className={`search-scope-btn${mode === "inline" ? " is-active" : ""}`}
                onClick={() => setMode("inline")}
                data-testid="link-mode-inline"
              >
                Inline Link
              </button>
            </div>
          </div>
        ) : null}
      </form>
    </ModalDialog>
  );
}
