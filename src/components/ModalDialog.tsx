import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

interface ModalDialogProps {
  open: boolean;
  dismissible?: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}

export function ModalDialog({
  open,
  dismissible = true,
  title,
  onClose,
  children,
  footer,
  testId,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedBackdropRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    onClose();
  };

  const isBackdropEvent = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className="folio-dialog"
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={event => { if (!dismissible) event.preventDefault(); }}
      onClose={handleClose}
      onMouseDown={(e) => {
        pressedBackdropRef.current = isBackdropEvent(e);
      }}
      onMouseUp={(e) => {
        if (dismissible && pressedBackdropRef.current && isBackdropEvent(e)) {
          dialogRef.current?.close();
        }
        pressedBackdropRef.current = false;
      }}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          {title}
        </h1>
        <button
          type="button"
          className="dialog-close-btn"
          aria-label="Close dialog"
          disabled={!dismissible}
          onClick={handleClose}
        >
          <X size={16} />
        </button>
      </div>
      <div className="dialog-body scroller">{children}</div>
      {footer ? <div className="dialog-footer">{footer}</div> : null}
    </dialog>
  );
}
