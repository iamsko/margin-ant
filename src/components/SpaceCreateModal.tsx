import { useEffect, useState, type FormEvent } from "react";
import { ImagePlus, X } from "lucide-react";
import { pickImageFile } from "../lib/api";
import { ModalDialog } from "./ModalDialog";

interface SpaceCreateModalProps {
  open: boolean;
  onSubmit: (name: string, coverSourcePath: string | null) => void;
  onClose: () => void;
}

export function SpaceCreateModal({
  open,
  onSubmit,
  onClose,
}: SpaceCreateModalProps) {
  const [name, setName] = useState("");
  const [coverPath, setCoverPath] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setCoverPath(null);
    }
  }, [open]);

  const handlePickCover = async () => {
    try {
      const selected = await pickImageFile();
      if (selected) {
        setCoverPath(selected);
      }
    } catch {
      // Ignored if dialog cancelled or unavailable
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onSubmit(trimmed, coverPath);
  };

  const fileName = coverPath
    ? coverPath.split(/[/\\]/).pop() ?? coverPath
    : null;

  return (
    <ModalDialog
      open={open}
      title="New Space"
      onClose={onClose}
      testId="create-space-modal"
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            data-testid="create-space-cancel-btn"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="create-space-form"
            className="btn-primary"
            disabled={!name.trim()}
            data-testid="create-space-submit-btn"
          >
            Create Space
          </button>
        </>
      }
    >
      <form id="create-space-form" onSubmit={handleSubmit} className="dialog-form-stack">
        <div className="form-field">
          <label className="form-label" htmlFor="space-name-input">
            Space Name
          </label>
          <input
            id="space-name-input"
            className="form-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Work, Journal, Research"
            autoFocus
            data-testid="create-space-name-input"
          />
        </div>

        <div className="form-field">
          <span className="form-label">Cover Image (optional)</span>
          <div className="cover-picker-box">
            <span className="cover-picker-name">
              {fileName ?? "No cover image selected"}
            </span>
            {coverPath ? (
              <button
                type="button"
                className="row-action-btn"
                aria-label="Clear selected cover"
                onClick={() => setCoverPath(null)}
              >
                <X size={14} />
              </button>
            ) : null}
            <button
              type="button"
              className="btn-secondary"
              onClick={handlePickCover}
              data-testid="create-space-pick-cover-btn"
            >
              <ImagePlus size={14} />
              Choose Image
            </button>
          </div>
          <span className="cover-picker-types">PNG, JPG, GIF, WebP, BMP or AVIF.</span>
        </div>
      </form>
    </ModalDialog>
  );
}
