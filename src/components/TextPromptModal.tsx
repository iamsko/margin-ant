import { useEffect, useState, type FormEvent } from "react";
import { ModalDialog } from "./ModalDialog";

interface TextPromptModalProps {
  open: boolean;
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  submitLabel?: string;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  onSubmit: (value: string) => void;
  onClose: () => void;
  testId?: string;
  inputTestId?: string;
}

export function TextPromptModal({
  open,
  title,
  label,
  initialValue = "",
  placeholder,
  submitLabel = "Save",
  secondaryActionLabel,
  onSecondaryAction,
  onSubmit,
  onClose,
  testId,
  inputTestId,
}: TextPromptModalProps) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
    }
  }, [open, initialValue]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <ModalDialog
      open={open}
      title={title}
      onClose={onClose}
      testId={testId}
      footer={
        <>
          {secondaryActionLabel && onSecondaryAction ? (
            <button
              type="button"
              className="btn-secondary dialog-footer-secondary-left"
              onClick={onSecondaryAction}
              data-testid="prompt-secondary-btn"
            >
              {secondaryActionLabel}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            data-testid="prompt-cancel-btn"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="text-prompt-form"
            className="btn-primary"
            disabled={!value.trim()}
            data-testid="prompt-submit-btn"
          >
            {submitLabel}
          </button>
        </>
      }
    >
      <form id="text-prompt-form" onSubmit={handleSubmit} className="form-field">
        <label className="form-label" htmlFor="text-prompt-input">
          {label}
        </label>
        <input
          id="text-prompt-input"
          className="form-input"
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          autoFocus
          data-testid={inputTestId ?? "prompt-input"}
        />
      </form>
    </ModalDialog>
  );
}
