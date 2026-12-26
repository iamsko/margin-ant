// Arrays are the display order. A card lives in exactly one column of its board.
export const PAPER_COLORS = ["Lemon", "Peach", "Rose", "Lilac", "Sky", "Mint"] as const;
export type PaperColor = typeof PAPER_COLORS[number];
export type AgendaItem = {
  id: string;
  kind: "sticky" | "text" | "task" | "divider";
  text: string;
  color: PaperColor;
  done: boolean;
};
export type AgendaColumn = { id: string; name: string; color: PaperColor; items: AgendaItem[] };
export type AgendaBoard = { id: string; name: string; columns: AgendaColumn[] };
export type AgendaState = { activeId: string; boards: AgendaBoard[] };

export const agendaId = (): string => globalThis.crypto?.randomUUID?.() ?? `a${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

const initialColumns = (): AgendaColumn[] => [
  { id: "todo", name: "To do", color: "Lemon", items: [] },
  { id: "in-progress", name: "In progress", color: "Sky", items: [] },
  { id: "done", name: "Done", color: "Mint", items: [] },
];

export function newBoard(name: string, id = agendaId()): AgendaBoard {
  return { id, name: name.trim() || "My board", columns: initialColumns() };
}

const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(x => x && typeof x === "object" && !Array.isArray(x)) : [];
const label = (value: unknown, fallback: string) => typeof value === "string" && value.trim() ? value.trim() : fallback;
const color = (value: unknown, fallback: PaperColor): PaperColor =>
  PAPER_COLORS.find(c => c === value) ?? fallback;

// Preserve valid ids on reload. Repair duplicates without losing the second item.
function uniqueId() {
  const seen = new Set<string>();
  return (value: unknown) => {
    let id = label(value, "");
    while (!id || seen.has(id)) id = agendaId();
    seen.add(id);
    return id;
  };
}

export function readAgenda(raw: unknown): AgendaState {
  const data = (raw ?? {}) as Partial<AgendaState>;
  const boardId = uniqueId();
  const boards = objects(data.boards).map((board, i) => {
    const columnId = uniqueId();
    const itemId = uniqueId();
    const columns = objects(board.columns).map((column, j): AgendaColumn => {
      const paper = color(column.color, PAPER_COLORS[j % PAPER_COLORS.length]);
      const items: AgendaItem[] = [];
      for (const item of objects(column.items)) {
        const { kind, text } = item;
        if (typeof text !== "string" || !text.trim()) continue;
        items.push({
          id: itemId(item.id),
          kind: kind === "sticky" || kind === "task" || kind === "divider" ? kind : "text",
          text, done: kind === "task" && item.done === true, color: color(item.color, paper),
        });
      }
      return { id: columnId(column.id), name: label(column.name, `Column ${j + 1}`), color: paper, items };
    });
    return { id: boardId(board.id), name: label(board.name, `Board ${i + 1}`), columns: columns.length ? columns : initialColumns() };
  });
  if (!boards.length) boards.push(newBoard("My board", "main"));
  return { activeId: boards.find(b => b.id === data.activeId)?.id ?? boards[0].id, boards };
}

export function saveBoard(agenda: AgendaState, board: AgendaBoard): AgendaState {
  const boards = agenda.boards.some(b => b.id === board.id)
    ? agenda.boards.map(b => b.id === board.id ? board : b)
    : [...agenda.boards, board];
  return { activeId: board.id, boards };
}

export function deleteBoard(agenda: AgendaState): AgendaState {
  const boards = agenda.boards.filter(b => b.id !== agenda.activeId);
  if (!boards.length) return readAgenda(null);
  const index = agenda.boards.findIndex(b => b.id === agenda.activeId);
  return { boards, activeId: boards[Math.max(0, index - 1)].id };
}

// Positions count the entries before the destination, excluding the moving entry.
function place<T extends { id: string }>(list: T[], value: T, index: number) {
  const next = list.filter(x => x.id !== value.id);
  next.splice(Math.max(0, index), 0, value);
  return next;
}

export function putColumn(board: AgendaBoard, column: AgendaColumn, index: number): AgendaBoard {
  return { ...board, columns: place(board.columns, column, index) };
}

export function putItem(board: AgendaBoard, item: AgendaItem, columnId: string, index: number): AgendaBoard {
  if (!board.columns.some(c => c.id === columnId)) return board;
  return {
    ...board,
    columns: board.columns.map(column => {
      if (column.id === columnId) return { ...column, items: place(column.items, item, index) };
      if (!column.items.some(i => i.id === item.id)) return column;
      return { ...column, items: column.items.filter(i => i.id !== item.id) };
    }),
  };
}
