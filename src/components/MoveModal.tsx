import { Folder as FolderIcon, Layers } from "lucide-react";
import type { Folder, Space } from "../types";
import { ModalDialog } from "./ModalDialog";

interface MoveNoteModalProps {
  open: boolean;
  noteTitle: string;
  currentFolderId: string;
  spaces: Space[];
  allFolders: Folder[];
  onSelectFolder: (targetFolderId: string) => void;
  onClose: () => void;
}

export function MoveNoteModal({
  open,
  noteTitle,
  currentFolderId,
  spaces,
  allFolders,
  onSelectFolder,
  onClose,
}: MoveNoteModalProps) {
  return (
    <ModalDialog
      open={open}
      title="Move Note"
      onClose={onClose}
      testId="move-note-modal"
      footer={
        <button
          type="button"
          className="btn-secondary"
          onClick={onClose}
          data-testid="move-note-cancel-btn"
        >
          Cancel
        </button>
      }
    >
      <p className="dialog-description">
        Choose a destination folder for <strong>{noteTitle || "Untitled Note"}</strong>.
      </p>

      {spaces.map((space) => {
        const spaceFolders = allFolders.filter((f) => f.space_id === space.id);
        if (spaceFolders.length === 0) return null;
        return (
          <div key={space.id} className="move-group">
            <div className="move-group-title">{space.name}</div>
            {spaceFolders.map((folder) => {
              const isCurrent = folder.id === currentFolderId;
              return (
                <button
                  key={folder.id}
                  type="button"
                  className="move-option-btn"
                  disabled={isCurrent}
                  onClick={() => onSelectFolder(folder.id)}
                  data-testid={`move-note-target-${folder.id}`}
                >
                  <span className="move-option-label">
                    <FolderIcon size={14} style={{ flexShrink: 0 }} />
                    <span className="move-option-label-text">{folder.name}</span>
                  </span>
                  {isCurrent ? (
                    <span className="move-option-badge">Current</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        );
      })}
    </ModalDialog>
  );
}

interface MoveFolderModalProps {
  open: boolean;
  folderName: string;
  currentSpaceId: string;
  spaces: Space[];
  onSelectSpace: (targetSpaceId: string) => void;
  onClose: () => void;
}

export function MoveFolderModal({
  open,
  folderName,
  currentSpaceId,
  spaces,
  onSelectSpace,
  onClose,
}: MoveFolderModalProps) {
  return (
    <ModalDialog
      open={open}
      title="Move Folder"
      onClose={onClose}
      testId="move-folder-modal"
      footer={
        <button
          type="button"
          className="btn-secondary"
          onClick={onClose}
          data-testid="move-folder-cancel-btn"
        >
          Cancel
        </button>
      }
    >
      <p className="dialog-description">
        Move <strong>{folderName}</strong> and all its notes to another Space.
      </p>

      <div className="move-group">
        {spaces.map((space) => {
          const isCurrent = space.id === currentSpaceId;
          return (
            <button
              key={space.id}
              type="button"
              className="move-option-btn"
              disabled={isCurrent}
              onClick={() => onSelectSpace(space.id)}
              data-testid={`move-folder-target-${space.id}`}
            >
              <span className="move-option-label">
                <Layers size={14} style={{ flexShrink: 0 }} />
                <span className="move-option-label-text">{space.name}</span>
              </span>
              {isCurrent ? (
                <span className="move-option-badge">Current</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </ModalDialog>
  );
}
