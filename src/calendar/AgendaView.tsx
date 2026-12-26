import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Columns3, GripVertical,
  ListTodo, Minus, PanelTop, Pencil, Plus, StickyNote, Trash2, Type,
} from "lucide-react";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import {
  agendaId, deleteBoard, newBoard, PAPER_COLORS, putColumn, putItem, saveBoard,
  type AgendaBoard, type AgendaColumn, type AgendaItem, type AgendaState, type PaperColor,
} from "./agendaModel";
import "./agenda.css";

const formats = [
  { id: "sticky", label: "Sticky", Icon: StickyNote, placeholder: "Write a sticky note" },
  { id: "task", label: "Task", Icon: ListTodo, placeholder: "What needs doing?" },
  { id: "text", label: "Text", Icon: Type, placeholder: "Write on the board" },
  { id: "divider", label: "Divider", Icon: Minus, placeholder: "Section name" },
] as const;

type Draft =
  | { type: "board" }
  | { type: "column"; column?: AgendaColumn }
  | { type: "item"; column: AgendaColumn; item?: AgendaItem; kind?: AgendaItem["kind"] };

type Props = { agenda: AgendaState; onChange: (next: AgendaState) => void };

export function AgendaView({ agenda, onChange }: Props) {
  const board = agenda.boards.find(b => b.id === agenda.activeId) ?? agenda.boards[0];
  // Switching boards also resets scroll, any pointer capture and editor state.
  return <Board key={board.id} agenda={agenda} board={board} onChange={onChange} />;
}

function Board({ agenda, board, onChange }: Props & { board: AgendaBoard }) {
  const [draft, setDraft] = useState<(Draft & { create?: boolean }) | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const reveal = useRef<string | null>(null);
  const save = (next: AgendaBoard, focus?: string) => {
    reveal.current = focus ?? null;
    onChange(saveBoard(agenda, next));
  };
  const drag = useBoardDrag(board, save);
  useLayoutEffect(() => {
    const node = track.current!;
    const update = () => {
      const left = node.scrollLeft > 1;
      const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
      setEdges(old => old.left === left && old.right === right ? old : { left, right });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update);
    return () => { observer.disconnect(); node.removeEventListener("scroll", update); };
  }, [board.columns.length]);
  useLayoutEffect(() => {
    if (!reveal.current) return;
    const target = Array.from(track.current!.querySelectorAll<HTMLElement>("[data-entry]"))
      .find(el => el.dataset.entry === reveal.current);
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    target?.querySelector("button")?.focus({ preventScroll: true });
    reveal.current = null;
  }, [board]);

  const page = (direction: number) => {
    const node = track.current!;
    node.scrollBy({ left: direction * (node.children[0]?.getBoundingClientRect().width || node.clientWidth) });
  };

  return (
    <section className="ag" aria-label="Agenda" data-testid="agenda">
      <div className="ag-bar">
        <label className="ag-board-select">
          <PanelTop size={17} />
          <span>{board.name}</span><ChevronDown size={14} />
          <select aria-label="Switch board" value={board.id}
            onChange={e => onChange({ ...agenda, activeId: e.target.value })}>
            {agenda.boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Edit board" title="Rename or delete board"
          onClick={() => setDraft({ type: "board" })}><Pencil size={14} /></button>
        <button type="button" aria-label="New board" title="New board" onClick={() => setDraft({ type: "board", create: true })}>
          <Plus size={15} /><span>New board</span>
        </button>
        <div className="ag-tools" role="group" aria-label="Add to board">
          {formats.map(({ id, label, Icon }) =>
            <button type="button" key={id} title={"Add " + label.toLowerCase()}
              onClick={() => setDraft({ type: "item", column: board.columns[0], kind: id, create: true })}>
              <Icon size={15} />{label}
            </button>)}
        </div>
        <button type="button" className="ag-column-new" aria-label="Add column" title="Add column"
          onClick={() => setDraft({ type: "column", create: true })}>
          <Columns3 size={15} /><span>Add column</span>
        </button>
        {(edges.left || edges.right) && <div className="ag-pages">
          <button type="button" aria-label="Previous column" title="Previous column" disabled={!edges.left} onClick={() => page(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" aria-label="Next column" title="Next column" disabled={!edges.right} onClick={() => page(1)}>
            <ChevronRight size={16} />
          </button>
        </div>}
      </div>
      <div className="ag-track" ref={track} data-dragging={drag.active || undefined}
        onPointerDownCapture={drag.resetClick} onClickCapture={drag.skipClick} onPointerMove={drag.move} onPointerUp={drag.drop}
        onPointerCancel={drag.cancel} onLostPointerCapture={drag.cancel}>
        {board.columns.map(column => {
          const editColumn = () => setDraft({ type: "column", column });
          return (
            <section key={column.id} className="ag-column" aria-label={column.name} data-entry={column.id} data-paper={column.color}>
              <header className="ag-heading" onPointerDown={e => drag.start(e, column)}>
                <button type="button" className="ag-label" aria-label={"Edit column " + column.name}
                  title={column.name + " · Edit or drag column"} onClick={editColumn}>
                  <i /><span>{column.name}</span>
                  <small>{column.items.filter(i => i.kind !== "divider").length}</small>
                </button>
                <button type="button" className="ag-grip" aria-label={"Move column " + column.name}
                  title="Drag or click to move column" onClick={editColumn}><GripVertical size={15} /></button>
              </header>
              <div className="ag-list">
                {column.items.map((item, index) => {
                  const edit = () => setDraft({ type: "item", column, item });
                  return (
                    <div className="ag-entry" key={item.id} data-entry={item.id}
                      data-kind={item.kind} data-paper={item.color} data-done={item.done || undefined}
                      onPointerDown={e => drag.start(e, column, item)}>
                      {item.kind === "task" && <input type="checkbox" aria-label={item.text} checked={item.done}
                        onChange={() => save(putItem(board, { ...item, done: !item.done }, column.id, index))} />}
                      <button type="button" className="ag-body" title="Click to edit or drag to move" onClick={edit}>
                        <span>{item.text}</span>
                      </button>
                      <button type="button" className="ag-grip" aria-label={"Move " + item.text}
                        title="Drag or click to move" onClick={edit}><GripVertical size={15} /></button>
                    </div>
                  );
                })}
                <button className="ag-add" type="button" aria-label={"Add item to " + column.name}
                  onClick={() => setDraft({ type: "item", column, create: true })}>
                  <Plus size={16} /> Add item
                </button>
              </div>
            </section>
          );
        })}
      </div>
      <div ref={drag.ghost} className="ag-ghost" aria-hidden="true" />
      {draft && <Editor draft={draft} board={board} agenda={agenda} save={save}
        removeBoard={() => onChange(deleteBoard(agenda))} close={() => setDraft(null)} />}
    </section>
  );
}

function Editor({ board, agenda, draft, save, removeBoard, close }: {
  board: AgendaBoard; agenda: AgendaState; draft: Draft & { create?: boolean };
  save: (next: AgendaBoard, focus?: string) => void; removeBoard: () => void; close: () => void;
}) {
  const column = draft.type === "board" ? undefined : draft.column;
  const item = draft.type === "item" ? draft.item : undefined;
  const original = draft.type === "board" ? board.name : draft.type === "column" ? column?.name : item?.text;
  const [text, setText] = useState(draft.create ? "" : original ?? "");
  const [kind, setKind] = useState(item?.kind ?? (draft.type === "item" ? draft.kind : undefined) ?? "sticky");
  const firstColor = item?.color ?? column?.color ?? PAPER_COLORS[board.columns.length % PAPER_COLORS.length];
  const [paper, setPaper] = useState<PaperColor>(firstColor);
  const [lane, setLane] = useState(column ?? board.columns[0]);
  const firstPosition = draft.type === "item"
    ? item ? draft.column.items.indexOf(item) : draft.column.items.length
    : column ? board.columns.indexOf(column) : board.columns.length;
  const [position, setPosition] = useState(firstPosition);
  const count = draft.type === "item"
    ? lane.items.length + (lane === column && item ? 0 : 1)
    : board.columns.length + (draft.create ? 1 : 0);
  const [deleting, setDeleting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const name = draft.type;
  const title = deleting ? "Delete " + name + "?" : (draft.create ? name === "board" ? "New " : "Add " : "Edit ") + name;
  const change = text.trim();
  const duplicate = name === "board" && agenda.boards.some(b =>
    (draft.create || b.id !== board.id) && b.name.toLowerCase() === change.toLowerCase());
  const canDelete = !draft.create && (name !== "column" || board.columns.length > 1);
  const dirty = text !== (draft.create ? "" : original) || (!draft.create && (
    paper !== firstColor || position !== firstPosition ||
    (name === "item" && (kind !== item?.kind || lane.id !== column?.id))
  ));
  useWindowCloseSave(() => !dirty);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (deleting) el.querySelector<HTMLButtonElement>(".ag-back")?.focus();
    else el.querySelector<HTMLInputElement | HTMLTextAreaElement>(".ag-field")?.focus();
  }, [deleting]);

  const submit = () => {
    if (!change || duplicate || deleting) return;
    if (draft.type === "board") {
      save(draft.create ? newBoard(change) : { ...board, name: change });
    } else if (draft.type === "column") {
      const id = column?.id ?? agendaId();
      save(putColumn(board, { id, name: change, color: paper, items: column?.items ?? [] }, position), id);
    } else {
      const id = item?.id ?? agendaId();
      const updated = { id, text: change, kind, color: paper, done: kind === "task" && !!item?.done };
      save(putItem(board, updated, lane.id, position), id);
    }
    close();
  };
  const remove = () => {
    if (name === "board") removeBoard();
    else if (name === "column") save({ ...board, columns: board.columns.filter(c => c !== column) });
    else save({ ...board, columns: board.columns.map(c => c === column
      ? { ...c, items: c.items.filter(i => i !== item) } : c) });
    close();
  };
  const goBack = () => deleting ? setDeleting(false) : close();

  return (
    <dialog className="ag-dialog" aria-label={title} ref={dialog} data-dirty={dirty || undefined}
      onCancel={e => { e.preventDefault(); goBack(); }}>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
        <h2>{title}</h2>
        {deleting ? <p>
          {name === "item" ? "This item will be permanently removed." :
            name === "column" ? "This removes the column and every item in it." :
              "This removes every column and item on this board."}
          {name === "board" && agenda.boards.length === 1 && " A new blank board will take its place."}
          <strong>{original}</strong>
        </p> : <>
          {name === "item" ? <>
            <div className="ag-formats" aria-label="Item type" role="group">
              {formats.map(({ id, Icon, label }) =>
                <button key={id} type="button" aria-pressed={id === kind}
                  onClick={() => { setKind(id); dialog.current?.querySelector("textarea")?.focus(); }}>
                  <Icon size={15} />{label}
                </button>)}
            </div>
            <textarea className="ag-field" aria-label="Item text" value={text} rows={4} title="Enter to save · Shift+Enter for a new line"
              data-paper={kind === "sticky" ? paper : undefined}
              placeholder={formats.find(f => f.id === kind)?.placeholder}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }} />
          </> : <label>{name === "board" ? "Board name" : "Column name"}
            <input className="ag-field" value={text} onChange={e => setText(e.target.value)}
              placeholder={name === "board" ? "Board name" : "Column name"} />
          </label>}
          {duplicate && <span role="alert">A board with this name already exists.</span>}
          {(name === "column" || (name === "item" && kind === "sticky")) &&
            <div className="ag-swatches" role="group" aria-label="Color">
              {PAPER_COLORS.map(c => <button key={c} type="button" aria-label={c} title={c}
                data-paper={c} aria-pressed={paper === c} onClick={() => setPaper(c)}>
                {paper === c && <Check size={15} />}
              </button>)}
            </div>}
          {name !== "board" && <div className="ag-place">
            {name === "item" && <label>Column
              <select aria-label="Column" value={lane.id} onChange={e => {
                const next = board.columns.find(c => c.id === e.target.value)!;
                setLane(next);
                setPosition(next === column && item ? next.items.indexOf(item) : next.items.length);
              }}>
                {board.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>}
            <label>Position
              <select aria-label="Position" value={position} onChange={e => setPosition(Number(e.target.value))}>
                {Array.from({ length: count }, (_, index) => <option key={index} value={index}>{index + 1} of {count}</option>)}
              </select>
            </label>
            <div>
              <button type="button" aria-label={name === "item" ? "Move up" : "Move left"} disabled={position === 0}
                onClick={() => setPosition(position - 1)}>{name === "item" ? <ArrowUp size={15} /> : <ChevronLeft size={15} />}</button>
              <button type="button" aria-label={name === "item" ? "Move down" : "Move right"} disabled={position >= count - 1}
                onClick={() => setPosition(position + 1)}>{name === "item" ? <ArrowDown size={15} /> : <ChevronRight size={15} />}</button>
            </div>
          </div>}
        </>}
        <footer>
          {canDelete && !deleting && <button type="button" className="ag-delete"
            onClick={() => setDeleting(true)}><Trash2 size={14} />Delete</button>}
          <button type="button" className="ag-back" onClick={goBack}>{deleting ? "Back" : "Cancel"}</button>
          {deleting
            ? <button type="button" key="remove" className="ag-remove" onClick={remove}>Delete {name}</button>
            : <button type="submit" className="ag-submit" disabled={!change || duplicate}>
              {draft.create ? name === "board" ? "Create board" : "Add " + name : "Save"}
            </button>}
        </footer>
      </form>
    </dialog>
  );
}

// Use pointer capture instead of HTML drag/drop, which Tauri reserves for files.
// Only the ghost and insertion line move during a drag. Commit one document edit
// on release, and leave the saved order untouched on Escape or lost capture.
function useBoardDrag(board: AgendaBoard, save: (next: AgendaBoard) => void) {
  const ghost = useRef<HTMLDivElement>(null);
  const held = useRef<{
    id: number; startX: number; startY: number; x: number; y: number;
    track: HTMLElement; source: HTMLElement; column: AgendaColumn; item?: AgendaItem;
    frame?: number; marker?: HTMLElement; target?: { index: number; columnId: string };
  } | null>(null);
  const swallow = useRef(false);
  const [active, setActive] = useState(false);

  function cancel() {
    const d = held.current;
    if (!d) return;
    held.current = null;
    if (d.frame !== undefined) cancelAnimationFrame(d.frame);
    d.source.removeAttribute("data-lifted");
    d.marker?.removeAttribute("data-insert");
    if (ghost.current) ghost.current.hidden = true;
    setActive(false);
  }

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, []);

  function start(e: ReactPointerEvent<HTMLElement>, column: AgendaColumn, item?: AgendaItem) {
    const el = e.target as Element;
    if (!e.isPrimary || e.button !== 0 || el.closest("input")) return;
    // Touch users can scroll over the card itself and drag with the handle.
    if (e.pointerType !== "mouse" && !el.closest(".ag-grip")) return;
    const button = el.closest("button") ?? e.currentTarget;
    button.setPointerCapture(e.pointerId);
    const source = e.currentTarget.closest<HTMLElement>("[data-entry]")!;
    held.current = {
      id: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
      track: source.closest<HTMLElement>(".ag-track")!, source, column, item,
    };
  }

  function paint() {
    const d = held.current;
    const preview = ghost.current;
    if (!d || !preview) return;
    const { track, x, y, item } = d;
    const r = track.getBoundingClientRect();
    const bounds = preview.parentElement!.getBoundingClientRect();
    const left = Math.max(0, Math.min(x - bounds.left + 10, bounds.width - preview.offsetWidth));
    const top = Math.max(0, Math.min(y - bounds.top + 10, bounds.height - preview.offsetHeight));
    preview.style.transform = "translate(" + left + "px," + top + "px)";
    d.marker?.removeAttribute("data-insert");
    d.target = undefined;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;
    track.scrollLeft += x > r.right - 34 ? 9 : x < r.left + 34 ? -9 : 0;
    const lanes = Array.from(track.querySelectorAll<HTMLElement>(".ag-column"));
    if (!item) {
      const others = lanes.filter(node => node !== d.source);
      const index = others.filter(node => {
        const b = node.getBoundingClientRect();
        return x > b.left + b.width / 2;
      }).length;
      d.target = { index, columnId: d.column.id };
      d.marker = others[index] ?? others[others.length - 1];
      d.marker?.setAttribute("data-insert", others[index] ? "left" : "right");
      return;
    }
    const lane = lanes.find(node => {
      const rect = node.getBoundingClientRect();
      return x >= rect.left && x <= rect.right;
    });
    if (!lane) return;
    const list = lane.querySelector<HTMLElement>(".ag-list")!;
    const rect = list.getBoundingClientRect();
    list.scrollTop += y > rect.bottom - 28 ? 8 : y < rect.top + 28 ? -8 : 0;
    const entries = Array.from(list.querySelectorAll<HTMLElement>(".ag-entry")).filter(node => node !== d.source);
    const index = entries.filter(node => {
      const b = node.getBoundingClientRect();
      return y > b.top + b.height / 2;
    }).length;
    d.target = { index, columnId: lane.dataset.entry! };
    d.marker = entries[index] ?? list.querySelector<HTMLElement>(".ag-add")!;
    d.marker.setAttribute("data-insert", "above");
  }

  function move(e: ReactPointerEvent) {
    const d = held.current;
    if (!d || e.pointerId !== d.id) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.frame !== undefined || Math.hypot(d.x - d.startX, d.y - d.startY) < 5) return;
    const preview = ghost.current!;
    preview.textContent = d.item?.text ?? d.column.name;
    preview.dataset.paper = d.item?.kind === "sticky" ? d.item.color : "";
    preview.hidden = false;
    d.source.dataset.lifted = "";
    swallow.current = true;
    setActive(true);
    const tick = () => {
      paint();
      d.frame = requestAnimationFrame(tick);
    };
    tick();
  }

  function drop(e: ReactPointerEvent) {
    const d = held.current;
    if (!d || e.pointerId !== d.id) return;
    if (d.frame !== undefined) {
      d.x = e.clientX;
      d.y = e.clientY;
      paint();
    }
    cancel();
    if (!d.target) return;
    const { index, columnId } = d.target;
    save(d.item ? putItem(board, d.item, columnId, index) : putColumn(board, d.column, index));
  }

  function skipClick(e: React.MouseEvent) {
    if (swallow.current && e.detail > 0) {
      e.stopPropagation();
      e.preventDefault();
    }
    swallow.current = false;
  }

  return { active, start, move, drop, cancel, ghost, skipClick, resetClick: () => { swallow.current = false; } };
}
