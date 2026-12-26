// Several pictures chosen at once: which ones, moving and copying them together, tidying them up,
// and the box you drag across empty page to choose them.
import { Fragment, Slice } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { arrange, type Arranged } from "../lib/pictureLayout";
import { changePicture, columnOf, holdPage, placePicture, relayoutPictures } from "./pictureFlow";

const key = new PluginKey<number[]>("pictureGroup");
const isPicture = (state: EditorState, pos: number) => state.doc.nodeAt(pos)?.type.name === "image";

/** The pictures chosen together; empty unless there are at least two. */
export const pickedPictures = (state: EditorState): number[] => key.getState(state) ?? [];

/** The pictures an action applies to: the group, or the one selected picture. */
export function activePictures(state: EditorState): number[] {
  const group = pickedPictures(state);
  if (group.length) return group;
  const { selection } = state;
  return selection instanceof NodeSelection && selection.node.type.name === "image" ? [selection.from] : [];
}

/** Chooses these pictures. One is an ordinary selection; none puts the cursor back in the text. */
export function pickPictures(view: EditorView, positions: number[]) {
  const picked = [...new Set(positions)].filter(p => isPicture(view.state, p)).sort((a, b) => a - b);
  const { tr, doc, selection } = view.state;
  if (picked.length) tr.setSelection(NodeSelection.create(doc, picked[picked.length - 1]));
  else if (selection instanceof NodeSelection) {
    const at = doc.resolve(selection.from), text = Selection.findFrom(at, 1, true) ?? Selection.findFrom(at, -1, true);
    if (text) tr.setSelection(text);
  }
  view.dispatch(tr.setMeta(key, picked.length > 1 ? picked : []));
}

export function togglePicture(view: EditorView, pos: number) {
  const now = activePictures(view.state);
  pickPictures(view, now.includes(pos) ? now.filter(p => p !== pos) : [...now, pos]);
}

export interface PictureParts { pos: number; wrap: HTMLElement; figure: HTMLElement; frame: HTMLElement; image: HTMLImageElement }

/** The elements that draw the picture at `pos`. */
export function pictureParts(view: EditorView, pos: number): PictureParts | null {
  const wrap = (view.nodeDOM(pos) as HTMLElement | null)?.querySelector?.<HTMLElement>(".note-pic");
  const figure = wrap?.querySelector<HTMLElement>(":scope > .note-pic-figure"), frame = figure?.querySelector<HTMLElement>(".note-pic-frame");
  const image = frame?.querySelector<HTMLImageElement>(".note-pic-img");
  return wrap && figure && frame && image ? { pos, wrap, figure, frame, image } : null;
}

export interface Landing { pos: number; at: { left: number; top: number }; attrs: Record<string, unknown> }

/** Puts pictures (or copies of them) down at points of the window, in one undo step, and leaves them chosen. */
export function landPictures(view: EditorView, landings: Landing[], copy = false) {
  if (!landings.length) return;
  const release = holdPage(view);
  let todo = landings.map(l => ({ ...l, own: view.state.doc.nodeAt(l.pos)?.attrs ?? {} })), done: number[] = [];
  // Take them out of the text first, so their new places are measured on the page as it will be.
  const lifted = copy ? [] : todo.map(l => pictureParts(view, l.pos)?.wrap).filter(w => w !== undefined);
  for (const wrap of lifted) wrap.classList.add("is-loose", "is-lifted");
  if (lifted.length) relayoutPictures(view);
  let first: Transaction | undefined;
  while (todo.length) {
    const [next, ...rest] = todo;
    const placed = placePicture(view, copy ? null : next.pos, next.at, copy ? { ...next.own, ...next.attrs } : next.attrs, first);
    todo = rest;
    if (!placed) continue;
    first ??= placed.tr;
    todo = rest.map(l => ({ ...l, pos: placed.tr.mapping.map(l.pos, 1) }));
    done = [...done.map(p => placed.tr.mapping.map(p, 1)), placed.pos];
  }
  for (const wrap of lifted) wrap.classList.remove("is-lifted");
  if (done.length > 1) pickPictures(view, done);
  queueMicrotask(release);
}

const sizeOf = (state: EditorState, p: PictureParts) => ({
  width: p.image.offsetWidth,
  height: state.doc.nodeAt(p.pos)?.attrs.height ? p.image.offsetHeight : null,
});

export function duplicatePictures(view: EditorView) {
  const parts = activePictures(view.state).map(p => pictureParts(view, p)).filter(p => p !== null);
  landPictures(view, parts.map(p => {
    const box = p.figure.getBoundingClientRect();
    return { pos: p.pos, at: { left: box.left + 24, top: box.top + 24 }, attrs: sizeOf(view.state, p) };
  }), true);
}

export function deletePictures(view: EditorView) {
  const tr = view.state.tr;
  for (const pos of [...activePictures(view.state)].sort((a, b) => b - a)) tr.delete(pos, pos + 1);
  if (tr.docChanged) view.dispatch(tr);
  view.focus();
}

/** Lines the chosen pictures up in a row or a column, at one height or one width, with even gaps. */
export function arrangePictures(view: EditorView, way: Arranged) {
  const parts = activePictures(view.state).map(p => pictureParts(view, p)).filter(p => p !== null);
  const scroll = view.dom.closest<HTMLElement>(".editor-scroll"), column = columnOf(view);
  const left = (scroll?.getBoundingClientRect().left ?? column.left) + 8, room = (scroll?.clientWidth ?? column.width) - 16;
  const placed = arrange(parts.map(p => {
    const r = p.frame.getBoundingClientRect();
    return { x: r.left - left, y: r.top, w: r.width, h: r.height };
  }), way, room);
  landPictures(view, parts.map((p, i) => {
    const { cx, cy, scale } = placed[i], size = sizeOf(view.state, p);
    const w = Math.round(size.width * scale), h = Math.round(p.image.offsetHeight * scale);
    const padX = p.frame.offsetWidth - p.image.offsetWidth, padY = p.frame.offsetHeight - p.image.offsetHeight;
    return { pos: p.pos, at: { left: left + cx - (w + padX) / 2, top: cy - (h + padY) / 2 }, attrs: { width: w, height: size.height === null ? null : h } };
  }));
}

/** Dragging across empty page draws a box; the pictures it touches are chosen. */
function boxSelect(view: EditorView, e: PointerEvent) {
  const target = e.target as Element | null, scroll = view.dom.closest<HTMLElement>(".editor-scroll");
  if (e.button !== 0 || e.pointerType !== "mouse" || !view.editable || !scroll || !target || !scroll.contains(target)) return;
  if (target.closest(".ProseMirror, input, textarea, button, a, [role=toolbar], .editor-title-row")) return;
  const area = scroll.getBoundingClientRect();
  if (e.clientX >= area.left + scroll.clientWidth) return;
  const spots: number[] = [];
  view.state.doc.descendants((node, pos) => { if (node.type.name === "image") spots.push(pos); });
  if (!spots.length) return;

  // Without this the browser starts selecting text from here.
  const noText = (ev: Event) => ev.preventDefault();
  scroll.addEventListener("mousedown", noText, { once: true });
  const keep = e.shiftKey ? activePictures(view.state) : [];
  const boxes = spots.map(pos => ({ pos, r: pictureParts(view, pos)?.frame.getBoundingClientRect() }));
  const top0 = scroll.scrollTop;
  let drawn: HTMLElement | null = null, last = "";
  const move = (ev: PointerEvent) => {
    if (!drawn && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
    if (!drawn) { drawn = document.createElement("div"); drawn.className = "note-pic-box"; scroll.append(drawn); }
    const by = scroll.scrollTop - top0;
    const l = Math.max(area.left, Math.min(e.clientX, ev.clientX)), r = Math.min(area.right, Math.max(e.clientX, ev.clientX));
    const t = Math.max(area.top, Math.min(e.clientY - by, ev.clientY)), b = Math.min(area.bottom, Math.max(e.clientY - by, ev.clientY));
    drawn.style.cssText = `left:${l}px;top:${t}px;width:${r - l}px;height:${b - t}px`;
    const hit = boxes.filter(({ r: x }) => x && x.left < r && x.right > l && x.top - by < b && x.bottom - by > t).map(x => x.pos);
    const next = [...new Set([...keep, ...hit])];
    if (String(next) !== last) { last = String(next); pickPictures(view, next); }
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    scroll.removeEventListener("mousedown", noText);
    if (!drawn) { if (!keep.length && activePictures(view.state).length) pickPictures(view, []); return; }
    drawn.remove();
    view.focus();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export const pictureGroupPlugin = () => new Plugin<number[]>({
  key,
  state: {
    init: () => [],
    apply(tr, picked, _, state) {
      const set = tr.getMeta(key) as number[] | undefined;
      if (set) return set;
      if (!picked.length || tr.selectionSet) return picked.length ? [] : picked;
      const mapped = tr.docChanged
        ? picked.map(p => tr.mapping.mapResult(p, 1)).filter(r => !r.deletedAfter && isPicture(state, r.pos)).map(r => r.pos)
        : picked;
      return mapped.length > 1 ? mapped : [];
    },
  },
  props: {
    decorations: state => DecorationSet.create(state.doc, pickedPictures(state).map(p => Decoration.node(p, p + 1, {}, { picked: true }))),
    handleKeyDown(view, e) {
      if (!activePictures(view.state).length) return false;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); duplicatePictures(view); return true; }
      const picked = pickedPictures(view.state);
      if (!picked.length) return false;
      if (e.key === "Escape") { pickPictures(view, []); return true; }
      if (e.key === "Delete" || e.key === "Backspace") { deletePictures(view); return true; }
      const step = STEPS[e.key];
      if (step && !mod) {
        const by = e.shiftKey ? 10 : 1, tr = view.state.tr;
        for (const pos of picked) {
          const attrs = view.state.doc.nodeAt(pos)?.attrs;
          if (attrs?.align !== "free") continue;
          tr.setNodeAttribute(pos, "offsetX", attrs.offsetX + step[0] * by).setNodeAttribute(pos, "offsetY", attrs.offsetY + step[1] * by);
        }
        view.dispatch(tr.setMeta(key, picked));
        return true;
      }
      // Typing would replace just one of them.
      return !mod && !e.altKey && (e.key.length === 1 || e.key === "Enter");
    },
    handleDOMEvents: {
      copy: (view, e) => takeGroup(view, e, false),
      cut: (view, e) => takeGroup(view, e, true),
    },
  },
  view(view) {
    const down = (e: PointerEvent) => boxSelect(view, e);
    document.addEventListener("pointerdown", down);
    return { destroy: () => document.removeEventListener("pointerdown", down) };
  },
});

/** Ctrl+C and Ctrl+X with several pictures chosen take all of them. */
function takeGroup(view: EditorView, e: ClipboardEvent, cut: boolean) {
  const picked = pickedPictures(view.state);
  if (!picked.length || !e.clipboardData) return false;
  const nodes = picked.map(p => view.state.doc.nodeAt(p)).filter(n => n !== null);
  const { dom, text } = view.serializeForClipboard(new Slice(Fragment.from(nodes), 0, 0));
  e.preventDefault();
  e.clipboardData.clearData();
  e.clipboardData.setData("text/html", dom.innerHTML);
  e.clipboardData.setData("text/plain", text);
  if (cut) deletePictures(view);
  return true;
}

/** Turns the picture a quarter to the right. */
export const quarterTurn = (view: EditorView, pos: number) => {
  const now = Number(view.state.doc.nodeAt(pos)?.attrs.rotate) || 0;
  changePicture(view, pos, { rotate: (Math.round(now / 90) * 90 + 90) % 360 });
};
