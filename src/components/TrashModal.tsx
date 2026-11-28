import { HoldDelete } from "./HoldDelete";
import { useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import type { TrashItem } from "../types";
import { ModalDialog } from "./ModalDialog";
import { formatRelativeTime } from "./timeUtils";

interface TrashModalProps {
  open: boolean;
  items: TrashItem[];
  loading: boolean;
  onClose: () => void;
  onRestore: (item: TrashItem) => void;
  onPurge: (item: TrashItem) => void;
  onEmpty: () => void;
}

export function TrashModal({
  open,
  items,
  loading,
  onClose,
  onRestore,
  onPurge,
  onEmpty,
}: TrashModalProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmId(null);
      setConfirmEmpty(false);
    }
  }, [open]);

  return (
    <ModalDialog
      open={open}
      title="Trash"
      onClose={onClose}
      testId="trash-modal"
      footer={
        <div className="trash-modal-footer">
          <span className="trash-modal-note">
            Notes stay here until you delete them forever.
          </span>
          <div className="trash-modal-footer-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
            {items.length > 0 ? (
              confirmEmpty ? (
                <HoldDelete testId="confirm-empty-trash-btn" label="Hold to delete forever" onComplete={()=>{setConfirmEmpty(false);onEmpty();}}/>
              ) : (
                <button
                  type="button"
                  className="trash-empty-btn"
                  onClick={() => setConfirmEmpty(true)}
                  data-testid="empty-trash-btn"
                >
                  Empty Trash
                </button>
              )
            ) : null}
          </div>
        </div>
      }
    >
      {loading ? (
        <div className="trash-empty-state">Loading Trash…</div>
      ) : items.length === 0 ? (
        <div className="trash-empty-state">
          <Trash2 size={20} />
          <p>Trash is empty.</p>
        </div>
      ) : (
        <div className="trash-modal-list">
          {items.map((item) => (
            <div className="trash-item" key={item.id}>
              <div className="trash-item-main">
                <span className="trash-item-title">
                  {item.title || "Untitled Note"}
                </span>
                <span className="trash-item-meta">
                  {item.space_name} / {item.folder_name} · deleted{" "}
                  {formatRelativeTime(item.deleted_at)}
                </span>
                {item.excerpt ? (
                  <span className="trash-item-excerpt">{item.excerpt}</span>
                ) : null}
              </div>
              <div className="trash-item-actions">
                <button
                  type="button"
                  className="btn-secondary trash-restore-btn"
                  onClick={() => onRestore(item)}
                  data-testid={`restore-note-btn-${item.id}`}
                >
                  <RotateCcw size={13} />
                  Restore
                </button>
                {confirmId === item.id ? (
                  <HoldDelete testId={`confirm-purge-note-btn-${item.id}`} label="Hold to delete forever" onComplete={()=>{setConfirmId(null);onPurge(item);}}/>
                ) : (
                  <button
                    type="button"
                    className="trash-delete-btn"
                    onClick={() => setConfirmId(item.id)}
                    title="Delete forever"
                    data-testid={`purge-note-btn-${item.id}`}
                  >
                    <Trash2 size={13} />
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </ModalDialog>
  );
}
