import { Clock3, RotateCcw } from "lucide-react";
import type { NoteRevisionSummary } from "../types";
import { ModalDialog } from "./ModalDialog";
import { formatRelativeTime } from "./timeUtils";

interface HistoryModalProps {
  open: boolean;
  noteTitle: string;
  items: NoteRevisionSummary[];
  loading: boolean;
  onClose: () => void;
  onRestore: (revision: NoteRevisionSummary) => void;
}

export function HistoryModal({
  open,
  noteTitle,
  items,
  loading,
  onClose,
  onRestore,
}: HistoryModalProps) {
  return (
    <ModalDialog
      open={open}
      title="Version History"
      onClose={onClose}
      testId="history-modal"
      footer={
        <div className="history-modal-footer">
          <span className="history-modal-note">
            Restoring saves the version you replace, so you can go back again.
          </span>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      <p className="history-modal-subtitle">{noteTitle || "Untitled Note"}</p>

      {loading ? (
        <div className="history-empty-state">Loading versions…</div>
      ) : items.length === 0 ? (
        <div className="history-empty-state">
          <Clock3 size={20} />
          <p>No earlier versions yet.</p>
          <span>Snapshots appear as you edit this note.</span>
        </div>
      ) : (
        <div className="history-list">
          {items.map((revision) => (
            <div className="history-item" key={revision.id}>
              <div className="history-item-head">
                <span>{formatRelativeTime(revision.created_at)}</span>
                <span>
                  {revision.word_count}{" "}
                  {revision.word_count === 1 ? "word" : "words"}
                </span>
              </div>
              <span className="history-item-title">
                {revision.title || "Untitled Note"}
              </span>
              <span className="history-item-preview">
                {revision.preview || "Empty note"}
              </span>
              <button
                type="button"
                className="btn-secondary history-restore-btn"
                onClick={() => onRestore(revision)}
                data-testid={`restore-revision-btn-${revision.id}`}
              >
                <RotateCcw size={13} />
                Restore this version
              </button>
            </div>
          ))}
        </div>
      )}
    </ModalDialog>
  );
}
