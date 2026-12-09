// Boards live in the data folder as small files: one index and one file per board. Saves run one at a time.
import { readStore, writeStore, serial } from "../lib/store";
import { boardStoreName, parseBoard, parseIndex, type Board, type BoardMeta } from "./model";

const INDEX = "boards";
const queue = serial();

export const loadIndex = async (): Promise<BoardMeta[]> => parseIndex(await readStore(INDEX));
export const loadBoard = async (id: string): Promise<Board | null> => parseBoard(await readStore(boardStoreName(id)));

export function saveIndex(list: BoardMeta[]): Promise<void> {
  return queue(() => writeStore(INDEX, JSON.stringify(list)));
}

export function saveBoard(board: Board): Promise<void> {
  const text = JSON.stringify({ ...board, updated: Date.now() });
  return queue(() => writeStore(boardStoreName(board.id), text));
}

/** Deleting empties the file; the index no longer lists it. */
export function eraseBoard(id: string): Promise<void> {
  return queue(() => writeStore(boardStoreName(id), ""));
}
