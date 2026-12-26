// Boards live in the data folder as small files: one index and one file per board. Saves run one at a time.
import { readStore, writeStore, serial } from "../lib/store";
import { boardStoreName, parseBoard, parseIndex, type Board, type BoardMeta } from "./model";

const INDEX = "boards";
const queue = serial();

// Reading waits its turn too, so it always sees what was saved just before it.
const readIndex = async () => parseIndex(await readStore(INDEX));
export const loadIndex = (): Promise<BoardMeta[]> => queue(readIndex);
export const loadBoard = (id: string): Promise<Board | null> => queue(async () => parseBoard(await readStore(boardStoreName(id))));

/** Saves a board and its line in the list, and returns the list. Boards saved by others stay in it. */
export function saveBoard(board: Board): Promise<BoardMeta[]> {
  const updated = Date.now(), text = JSON.stringify({ ...board, updated });
  const meta: BoardMeta = { id: board.id, title: board.title, updated };
  return queue(async () => {
    await writeStore(boardStoreName(board.id), text);
    const all = await readIndex();
    const list = all.some(m => m.id === board.id) ? all.map(m => (m.id === board.id ? meta : m)) : [...all, meta];
    await writeStore(INDEX, JSON.stringify(list));
    return list;
  });
}

/** Deleting empties the file and takes the board off the list, which is returned. */
export function eraseBoard(id: string): Promise<BoardMeta[]> {
  return queue(async () => {
    await writeStore(boardStoreName(id), "");
    const list = (await readIndex()).filter(m => m.id !== id);
    await writeStore(INDEX, JSON.stringify(list));
    return list;
  });
}
