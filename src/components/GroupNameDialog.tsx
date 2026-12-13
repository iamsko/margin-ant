import { useState, type FormEvent } from "react";
import { ModalDialog } from "./ModalDialog";

interface Props {
  onCreate: (name: string) => void;
  onClose: () => void;
}

/** Asks for a name, then makes a new, empty group of spaces. */
export function GroupNameDialog({ onCreate, onClose }: Props) {
  const [name, setName] = useState("");
  const ready = name.trim().length > 0;
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready) return;
    onCreate(name.trim());
    onClose();
  };
  return (
    <ModalDialog
      open
      title="New group"
      onClose={onClose}
      testId="group-name-dialog"
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!ready} onClick={() => submit()} data-testid="group-create">Create group</button>
        </>
      )}
    >
      <form onSubmit={submit} className="group-name-form">
        <label htmlFor="group-name-input">Name</label>
        <input
          id="group-name-input"
          className="form-input"
          type="text"
          value={name}
          maxLength={60}
          autoFocus
          placeholder="Trips, Work, Ideas…"
          data-testid="group-name-input"
          onChange={(event) => setName(event.target.value)}
        />
        <p className="group-name-hint">It starts empty. Drag spaces onto it, or right-click a space and choose Add to.</p>
      </form>
    </ModalDialog>
  );
}
