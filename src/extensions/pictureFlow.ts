// Loose pictures on a note's page. Each one is a zero-height block in the text plus an offset, so it
// sits exactly where it was put and still travels with the words beside it when text is added above.
import { NodeSelection, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { textSpacers, type Placed } from "../lib/pictureLayout";

const RELAYOUT = "note-picture-layout";
/** Settles the text around loose pictures now, before the screen is next drawn. */
export const relayoutPictures = (view: EditorView) => view.dom.dispatchEvent(new Event(RELAYOUT));

/** The text column, in window coordinates. */
export function columnOf(view: EditorView) {
  const rect = view.dom.getBoundingClientRect();
  const style = getComputedStyle(view.dom);
  const left = rect.left + parseFloat(style.paddingLeft);
  return { left, width: rect.right - parseFloat(style.paddingRight) - left };
}

/** The room a picture takes in the window: its caption too, and its corners when it is turned. */
export function outerBox(wrap: Element) {
  const figure = wrap.querySelector(".note-pic-figure")?.getBoundingClientRect(), frame = wrap.querySelector(".note-pic-frame")?.getBoundingClientRect();
  return figure && frame ? {
    left: Math.min(figure.left, frame.left), top: Math.min(figure.top, frame.top),
    right: Math.max(figure.right, frame.right), bottom: Math.max(figure.bottom, frame.bottom),
  } : null;
}

function layout(view: EditorView) {
  const wraps = [...view.dom.querySelectorAll<HTMLElement>(":scope > * > .note-pic.is-loose")];
  if (!wraps.length) return;
  const last = wraps.map(() => "");
  // Moving text can move the pictures below it, so settle in a few rounds.
  for (let round = 0; round < 4; round++) {
    const column = columnOf(view);
    const placed: Placed[] = [];
    wraps.forEach((wrap, id) => {
      if (wrap.dataset.over === "true" || wrap.classList.contains("is-lifted")) return;
      const anchor = wrap.getBoundingClientRect().top;
      const box = outerBox(wrap);
      if (box) placed.push({ id, anchor, x: box.left - column.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top });
    });
    const spacers = new Map(textSpacers(placed, column.width).map(s => [s.id, s]));
    let changed = false;
    wraps.forEach((wrap, id) => {
      const s = spacers.get(id);
      const css = s ? `float:${s.side};width:${Math.round(s.width)}px;height:${Math.round(s.height)}px;shape-outside:${s.shape}` : "";
      if (css === last[id] && round > 0) return;
      const spacer = wrap.querySelector<HTMLElement>(".note-pic-space");
      if (spacer && spacer.dataset.css !== css) { spacer.style.cssText = css; spacer.dataset.css = css; changed = true; }
      last[id] = css;
    });
    if (!changed) break;
  }
}

export const pictureFlowPlugin = () => new Plugin({
  key: new PluginKey("pictureFlow"),
  view(view) {
    let frame = 0, size = "";
    const run = () => {
      frame = 0;
      layout(view);
      size = `${view.dom.clientWidth}x${view.dom.clientHeight}`;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(run); };
    const now = () => { cancelAnimationFrame(frame); run(); };
    // The size recorded after our own change does not start another round.
    const watch = new ResizeObserver(() => { if (`${view.dom.clientWidth}x${view.dom.clientHeight}` !== size) schedule(); });
    watch.observe(view.dom);
    view.dom.addEventListener(RELAYOUT, now);
    schedule();
    return {
      update: (_, before) => { if (before.doc !== view.state.doc) schedule(); },
      destroy: () => {
        cancelAnimationFrame(frame);
        watch.disconnect();
        view.dom.removeEventListener(RELAYOUT, now);
      },
    };
  },
});

/**
 * Keeps the page as tall as it is while a picture moves, so taking one out of the text cannot make a page
 * that is scrolled to its end jump. Call the result once it has landed: the spare room goes as you scroll up.
 */
export function holdPage(view: EditorView): () => void {
  const page = view.dom.parentElement, scroll = view.dom.closest<HTMLElement>(".editor-scroll");
  if (!page || !scroll) return () => {};
  // What the pane adds around the page, measured with the page tall enough that nothing else decides the height.
  const total = scroll.scrollHeight;
  page.style.minHeight = `${total + 5000}px`;
  const around = scroll.scrollHeight - page.offsetHeight;
  let keep = total - around;
  page.style.minHeight = `${keep}px`;
  const trim = () => {
    keep = Math.min(keep, Math.ceil(scroll.scrollTop + scroll.clientHeight - around));
    page.style.minHeight = `${Math.max(0, keep)}px`;
    if (page.offsetHeight <= keep) return;
    page.style.minHeight = "";
    scroll.removeEventListener("scroll", trim);
  };
  return () => { scroll.addEventListener("scroll", trim, { passive: true }); trim(); };
}

const isLoose = (node: { type: { name: string }; attrs: Record<string, unknown> }) => node.type.name === "image" && node.attrs.align === "free";

function setAttrs(tr: Transaction, pos: number, attrs: Record<string, unknown>) {
  for (const [key, value] of Object.entries(attrs)) tr.setNodeAttribute(pos, key, value);
  return tr;
}

/** Changes a picture without losing the selection on it. */
export const changePicture = (view: EditorView, pos: number, attrs: Record<string, unknown>) => view.dispatch(setAttrs(view.state.tr, pos, attrs));

/**
 * Puts a picture's top-left corner at a point of the window: the one at `pos`, or a new one when `pos` is null.
 * It is tied to the block of text beside that point, all in one undo step (that of `after`, when given).
 */
export function placePicture(view: EditorView, pos: number | null, at: { left: number; top: number }, attrs: Record<string, unknown>, after?: Transaction): { tr: Transaction; pos: number } | null {
  const { state } = view;
  let beside: { offset: number; top: number } | null = null;
  state.doc.forEach((node, offset) => {
    if (offset === pos || isLoose(node)) return;
    const dom = view.nodeDOM(offset);
    if (!(dom instanceof HTMLElement)) return;
    const top = dom.getBoundingClientRect().top;
    if (!beside || top <= at.top) beside = { offset, top };
  });
  const target = beside as { offset: number; top: number } | null;
  const column = columnOf(view);
  const own = pos === null ? null : state.doc.nodeAt(pos);
  if (pos !== null && !own) return null;
  const place = { ...attrs, align: "free", offsetX: Math.round(at.left - column.left), offsetY: Math.round(at.top - (target?.top ?? view.dom.getBoundingClientRect().top)) };

  // Already in front of that block, with only other loose pictures between: it can stay where it is in the text.
  let stays = pos !== null && !target;
  if (pos !== null && target && state.doc.resolve(pos).depth === 0 && pos < target.offset) {
    stays = true;
    state.doc.nodesBetween(pos, target.offset, (node, offset) => {
      if (offset < target.offset && offset !== pos && !isLoose(node)) stays = false;
      return false;
    });
  }

  const tr = state.tr;
  let to = pos ?? 0;
  if (stays && pos !== null) setAttrs(tr, pos, place);
  else {
    const node = own ? own.type.create({ ...own.attrs, ...place }) : state.schema.nodes.image.create(place);
    if (own && pos !== null) tr.delete(pos, pos + own.nodeSize);
    to = tr.mapping.map(target?.offset ?? state.doc.content.size, -1);
    tr.insert(to, node);
  }
  tr.setSelection(NodeSelection.create(tr.doc, to));
  if (after) tr.setMeta("appendedTransaction", after);
  view.dispatch(tr);

  // The gap above a block depends on its neighbours, so measure where the picture's anchor really ended up.
  const dom = view.nodeDOM(to);
  if (!(dom instanceof HTMLElement)) return { tr, pos: to };
  const offsetY = Math.round(at.top - dom.getBoundingClientRect().top);
  if (offsetY !== place.offsetY) view.dispatch(setAttrs(view.state.tr, to, { offsetY }).setMeta("appendedTransaction", tr));
  return { tr, pos: to };
}

/** The next layer in front of, or behind, every other loose picture. */
export function pictureLayer(view: EditorView, pos: number, where: "front" | "back") {
  const others: number[] = [];
  view.state.doc.descendants((node, p) => { if (isLoose(node) && p !== pos) others.push(Number(node.attrs.z) || 0); });
  if (!others.length) return 0;
  return where === "front" ? Math.max(...others) + 1 : Math.min(...others) - 1;
}
