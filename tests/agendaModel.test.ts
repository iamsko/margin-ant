import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deleteBoard, newBoard, putColumn, putItem, readAgenda, saveBoard, type AgendaItem,
} from "../src/calendar/agendaModel.ts";

const note = (id: string, kind: AgendaItem["kind"] = "sticky"): AgendaItem => ({
  id, kind, color: "Lilac", text: "Work\n" + id, done: kind === "task",
});

test("an older calendar starts with a clean usable board", () => {
  for (const value of [undefined, null, {}, { boards: [] }, 22]) {
    const { boards, activeId } = readAgenda(value);
    assert.equal(boards.length, 1);
    assert.equal(boards[0].id, activeId);
    assert.deepEqual(boards[0].columns.map(c => c.name), ["To do", "In progress", "Done"]);
    assert.ok(boards[0].columns.every(c => !c.items.length));
  }
});

test("read repairs malformed data, duplicate ids, colors and missing active board without losing valid text", () => {
  const saved = readAgenda({ activeId: "gone", boards: [
    null, { id: "b", name: " ", columns: [
      { id: "work", color: "Mint", items: [null, { id: "i", text: "  details", kind: "unknown", color: "red" }] },
      { id: "work", items: [{ id: "i", text: "More" }, { text: 15 }, { text: "  " }] },
    ] },
    { id: "b", columns: "missing" },
  ] });
  assert.equal(saved.activeId, "b");
  assert.notEqual(saved.boards[0].id, saved.boards[1].id);
  assert.equal(saved.boards[1].columns.length, 3);
  const [a, b] = saved.boards[0].columns;
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.items[0].id, b.items[0].id);
  assert.deepEqual(a.items[0], { id: "i", color: "Mint", text: "  details", kind: "text", done: false });
  assert.equal(b.items.length, 1);
  assert.deepEqual(readAgenda(saved), saved);
});

test("all four item types, task state, custom column positions, names and selected board round trip", () => {
  const start = readAgenda(null);
  let board = newBoard("Launch");
  board = putColumn(board, { id: "custom", name: "QA", color: "Rose", items: [] }, 0);
  for (const kind of ["sticky", "divider", "text", "task"] as const) {
    board = putItem(board, note(kind, kind), "custom", 99);
  }
  board = putColumn(board, board.columns[0], 1);
  assert.deepEqual(board.columns.map(c => c.id), ["todo", "custom", "in-progress", "done"]);
  const agenda = saveBoard(start, board);
  const renamed = saveBoard(agenda, { ...board, name: "Spring launch" });
  assert.equal(renamed.boards.length, 2);
  assert.equal(renamed.activeId, board.id);
  assert.equal(agenda.boards[1].name, "Launch");
  assert.deepEqual(readAgenda(JSON.parse(JSON.stringify(renamed))), renamed);
  assert.deepEqual(deleteBoard(renamed), start);
  assert.deepEqual(deleteBoard(start), readAgenda(null));
});

test("moving in either direction within and between columns preserves every card exactly once", () => {
  let board = newBoard("Work");
  for (const id of ["1", "2", "3"]) board = putItem(board, note(id), "todo", 99);
  const moved = putItem(board, note("1"), "todo", 2);
  const movedBack = putItem(moved, note("1"), "todo", 0);
  assert.deepEqual(board.columns[0].items.map(i => i.id), ["1", "2", "3"]);
  assert.deepEqual(moved.columns[0].items.map(i => i.id), ["2", "3", "1"]);
  assert.deepEqual(movedBack, board);
  const across = putItem(board, note("2", "task"), "done", 0);
  assert.deepEqual(across.columns.map(c => c.items.map(i => i.id)), [["1", "3"], [], ["2"]]);
  assert.equal(across.columns[2].items[0].done, true);
  assert.equal(putItem(across, note("3"), "missing", 0), across);
});
