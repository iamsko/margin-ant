import { HoldDelete } from "./HoldDelete";
import { ModalDialog } from "./ModalDialog";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  danger = true,
  onConfirm,
  onCancel,
  testId,
}: ConfirmDialogProps) {
  const requiresHold = danger && /delete|trash/i.test(title + " " + confirmLabel);

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={onCancel}
      testId={testId}
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            autoFocus
            onClick={onCancel}
            data-testid="confirm-cancel-btn"
          >
            Cancel
          </button>
          {requiresHold ? (
            <HoldDelete
              testId="confirm-accept-btn"
              label="Hold to Delete"
              onComplete={onConfirm}
            />
          ) : (
            <button
              type="button"
              className={danger ? "btn-danger" : "btn-primary"}
              onClick={onConfirm}
              data-testid="confirm-accept-btn"
            >
              {confirmLabel}
            </button>
          )}
        </>
      }
    >
      <p className="dialog-description">{description}</p>
    </ModalDialog>
  );
}
