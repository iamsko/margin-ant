import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import type { Space } from "../types";
import { ModalDialog } from "./ModalDialog";
import { SpaceArt, type SpacePage } from "./SpaceArt";
import { lookOf, useFolderLooks } from "../lib/useFolderLooks";

interface Props {
  name: string;
  /** What the stack is called on the page. */
  label: string;
  spaces: Space[];
  pageOf: (space: Space) => SpacePage;
  playing: boolean;
  onRename: (name: string) => void;
  onOpen: (space: Space, art: HTMLElement | null) => void;
  onMenu: (space: Space, event: MouseEvent<HTMLElement>) => void;
  /** A space was dragged out of the box. */
  onTakeOut: (space: Space) => void;
  onDelete: () => void;
  onClose: () => void;
}

/** The spaces inside a group. Dragging one outside the box takes it out of the group. */
export function StackDialog({ name, label, spaces, pageOf, playing, onRename, onOpen, onMenu, onTakeOut, onDelete, onClose }: Props) {
  const [draft, setDraft] = useState(name === "Stack" ? "" : name);
  const looks = useFolderLooks();
  const body = useRef<HTMLDivElement>(null);
  const held = useRef<{ id: string; x: number; y: number; moved: boolean; element: HTMLElement } | null>(null);
  const dragged = useRef(false);
  const [outside, setOutside] = useState(false);

  useEffect(() => { setDraft(name === "Stack" ? "" : name); }, [name]);

  const rename = () => {
    const next = draft.trim() || "Group";
    if (next !== name) onRename(next);
  };

  const isOutside = (x: number, y: number) => {
    const box = body.current?.closest("dialog")?.getBoundingClientRect();
    return !!box && (x < box.left || x > box.right || y < box.top || y > box.bottom);
  };
  const down = (event: PointerEvent<HTMLButtonElement>, space: Space) => {
    if (event.button !== 0) return;
    dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { id: space.id, x: event.clientX, y: event.clientY, moved: false, element: event.currentTarget };
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const now = held.current;
    if (!now) return;
    const dx = event.clientX - now.x;
    const dy = event.clientY - now.y;
    if (!now.moved && Math.hypot(dx, dy) < 6) return;
    now.moved = true;
    dragged.current = true;
    now.element.style.transform = `translate(${dx}px, ${dy}px)`;
    setOutside(isOutside(event.clientX, event.clientY));
  };
  const up = (event: PointerEvent<HTMLButtonElement>, space: Space) => {
    const now = held.current;
    held.current = null;
    if (!now) return;
    now.element.style.transform = "";
    setOutside(false);
    if (now.moved && event.type === "pointerup" && isOutside(event.clientX, event.clientY)) onTakeOut(space);
  };

  return (
    <ModalDialog open title={label} onClose={onClose} testId="stack-dialog">
      <div ref={body} className="stack-body">
        <input
          className="stack-name"
          type="text"
          value={draft}
          maxLength={60}
          aria-label="Group name"
          placeholder={label}
          data-testid="stack-name"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={rename}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        />
        <div className="stack-grid">
          {spaces.map((space, index) => (
            <button
              key={space.id}
              type="button"
              className="space-tile-open stack-member"
              style={{ "--i": index } as CSSProperties}
              data-testid={`stack-member-${space.id}`}
              title={`${space.name}. Drag outside the box to take it out.`}
              aria-haspopup="menu"
              onPointerDown={(event) => down(event, space)}
              onPointerMove={move}
              onPointerUp={(event) => up(event, space)}
              onPointerCancel={(event) => up(event, space)}
              onClick={(event) => {
                if (!dragged.current) onOpen(space, event.currentTarget.querySelector<HTMLElement>(".space-tile-art"));
                dragged.current = false;
              }}
              onContextMenu={(event) => onMenu(space, event)}
            >
              <span className="space-tile-art" aria-hidden="true"><SpaceArt space={space} playing={playing} page={pageOf(space)} look={lookOf(looks, space.id)} /></span>
              <strong dir="auto">{space.name}</strong>
            </button>
          ))}
        </div>
        {spaces.length === 0 && (
          <p className="stack-empty" data-testid="stack-empty">
            Nothing in this group yet. Drag a space onto its square, or right-click a space and choose Add to with this group's name.
          </p>
        )}
        <div className="stack-foot">
          <p className="stack-hint" data-outside={outside}>
            {spaces.length === 0 ? "" : outside ? "Let go to take it out" : "Drag one out to take it out of the group"}
          </p>
          <button type="button" className="btn-secondary stack-delete" onClick={onDelete} data-testid="stack-delete">Delete group</button>
        </div>
      </div>
    </ModalDialog>
  );
}
