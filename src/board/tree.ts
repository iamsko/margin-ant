// Skill trees: the helper gives skills and what each one needs first; this lays them out as a board.
import { newBoard } from "./model";
import { layoutTree, type TreeNode } from "./treeLayout";
import { saveBoard } from "./storage";

export type { TreeNode };

/** Makes a new board holding the tree, saves it, and returns its id. */
export async function makeTreeBoard(title: string, nodes: TreeNode[]): Promise<string> {
  const board = newBoard(title.trim() || "Skill tree");
  board.items = layoutTree(nodes);
  await saveBoard(board);
  return board.id;
}
