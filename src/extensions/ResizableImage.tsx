import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { AlignJustify, BringToFront, Captions, Copy, Crop, Expand, Frame, ImagePlus, MoveHorizontal, PenLine, RotateCw, SendToBack, Trash2, WrapText } from "lucide-react";
import { AnnotateModal } from "../components/AnnotateModal";
import { PopupMenu, type MenuItem } from "../components/PopupMenu";
import { mediaSrc } from "../lib/mediaSrc";
import { createGalleryData, isImageFrame, nextImageFrame, type ImageFrame } from "../lib/imageGalleryModel";
import { openImageLightbox, pickAndImportNoteImages } from "../lib/noteImageImport";
import { fitToPane, resizeTurned, snapMove, turnTo, type Box, type Handle } from "../lib/pictureLayout";
import { changePicture, columnOf, outerBox, pictureFlowPlugin, pictureLayer, placePicture, relayoutPictures } from "./pictureFlow";
import { duplicatePictures, landPictures, pickedPictures, pictureGroupPlugin, pictureParts, quarterTurn, togglePicture, type PictureParts } from "./pictureGroup";
import "../styles/note-pictures.css";

/** "free" is a loose picture, placed anywhere on the page. The rest sit in the text, one after another. */
export type ImageAlign = "left" | "center" | "right" | "float-left" | "float-right" | "full" | "free";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    resizableImage: {
      setImage: (options: {
        src: string;
        alt?: string;
        title?: string;
        width?: number | null;
        height?: number | null;
        align?: ImageAlign;
        frame?: ImageFrame;
        offsetX?: number;
        offsetY?: number;
        caption?: string;
      }) => ReturnType;
    };
  }
}

/** The shape of each picture seen so far, so one that is drawn again takes its full room before it has loaded. */
const shapes = new Map<string, string>();
/** What the next look is called, from each one. */
const NEXT_LOOK: Record<ImageFrame, string> = { clean: "Add a frame", framed: "Raise it off the page", lifted: "Make it plain" };
const ALL_HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Handle[] = ["e", "se", "s", "sw", "w"];
/** How far the pointer moves before a click becomes a drag. */
const DRAG_START = 4;
const EDGE = 48;

function PictureView({ node, updateAttributes, selected: chosen, deleteNode, editor, getPos, decorations }: NodeViewProps) {
  const src = (node.attrs.src as string) || "";
  const alt = (node.attrs.alt as string) || "";
  const align = ((node.attrs.align as ImageAlign) || "center");
  const loose = align === "free";
  const frame: ImageFrame = isImageFrame(node.attrs.frame) ? node.attrs.frame : "clean";
  const caption = (node.attrs.caption as string) || "";
  const showCaption = Boolean(node.attrs.showCaption) || caption.length > 0;
  const over = Boolean(node.attrs.over);
  const rotate = loose ? Number(node.attrs.rotate) || 0 : 0;
  // One of several chosen together. Only a picture chosen alone shows its handles and bar.
  const picked = decorations.some(d => (d as { spec?: { picked?: boolean } }).spec?.picked);
  const selected = chosen && !picked;
  const editable = editor.isEditable;

  const wrap = useRef<HTMLDivElement | null>(null);
  const figure = useRef<HTMLElement | null>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const guideX = useRef<HTMLSpanElement | null>(null);
  const guideY = useRef<HTMLSpanElement | null>(null);
  const readout = useRef<HTMLSpanElement | null>(null);
  // Only that a drag is on. Where it is goes straight to the page, so the picture keeps up with the pointer.
  const [busy, setBusy] = useState<"move" | "size" | "turn" | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; host: Element } | null>(null);
  const [writingCaption, setWritingCaption] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [pane, setPane] = useState({ width: 0, before: 0, after: 0 });

  const view = () => editor.view;
  const position = () => { const pos = typeof getPos === "function" ? getPos() : undefined; return typeof pos === "number" ? pos : null; };
  const change = (attrs: Record<string, unknown>) => { const pos = position(); if (pos !== null) changePicture(view(), pos, attrs); };
  const select = () => {
    const pos = position();
    if (pos === null) return;
    view().dispatch(view().state.tr.setSelection(NodeSelection.create(view().state.doc, pos)));
    view().focus();
  };
  // Found from the page, not from the picture: a new picture is drawn before it is attached to the page.
  const scroller = () => editor.view.dom.closest<HTMLElement>(".editor-scroll");

  /** The text column, and how far a picture may go past it on each side. */
  const room = () => {
    const column = columnOf(editor.view), scroll = scroller();
    const left = scroll?.getBoundingClientRect().left ?? column.left;
    return {
      ...column,
      before: Math.max(0, Math.round(column.left - left) - 8),
      after: Math.max(0, Math.round(left + (scroll?.clientWidth ?? 0) - column.left - column.width) - 8),
    };
  };

  useEffect(() => () => stopDrag.current?.(), []);
  useEffect(() => { if (!selected) setWritingCaption(false); }, [selected]);

  // How much room the pane has, so a picture placed in a wide pane stays reachable in a narrow one.
  useLayoutEffect(() => {
    if (!loose) return;
    const measure = () => {
      const { width, before, after } = room();
      setPane(p => p.width === width && p.before === before && p.after === after ? p : { width, before, after });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(editor.view.dom);
    const scroll = scroller();
    if (scroll) watch.observe(scroll);
    return () => watch.disconnect();
  }, [loose, editor]);

  // Once a picture is drawn in its new place (and not before), the text settles around it.
  useLayoutEffect(() => { relayoutPictures(editor.view); }, [editor, node.attrs, busy]);

  /** Follows the pointer until it is let go. Distances are on the page, so scrolling counts. Escape puts everything back. */
  const follow = (e: ReactPointerEvent, kind: "move" | "size" | "turn", step: (dx: number, dy: number, keys: { line: boolean; copy: boolean }) => void, done: () => void, undo?: () => void) => {
    const scroll = scroller();
    const from = { x: e.clientX, y: e.clientY, top: scroll?.scrollTop ?? 0 };
    // The page scrolls along only as far as it already goes: a held picture must not keep making it longer.
    const end = scroll ? scroll.scrollHeight - scroll.clientHeight : 0;
    const restore = [figure.current!, image.current!, image.current!.parentElement!].map(el => [el, el.style.cssText] as const);
    let last = { x: e.clientX, y: e.clientY, line: e.shiftKey, copy: e.altKey }, started = false, frameId = 0;
    const apply = () => step(last.x - from.x, last.y - from.y + (scroll?.scrollTop ?? 0) - from.top, last);
    const tick = () => {
      // Carried towards the top or bottom of the pane, the page scrolls along.
      frameId = 0;
      if (!scroll || kind !== "move") return;
      const box = scroll.getBoundingClientRect();
      const by = last.y < from.y && last.y < box.top + EDGE ? last.y - box.top - EDGE
        : last.y > from.y && last.y > box.bottom - EDGE ? last.y - box.bottom + EDGE : 0;
      const next = Math.max(0, Math.min(end, scroll.scrollTop + Math.max(-18, Math.min(18, by / 3))));
      if (!by || Math.abs(next - scroll.scrollTop) < 1) return;
      scroll.scrollTop = next;
      apply();
      frameId = requestAnimationFrame(tick);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      last = { x: ev.clientX, y: ev.clientY, line: ev.shiftKey, copy: ev.altKey };
      if (!started) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_START) return;
        started = true;
        scroll?.classList.add("is-moving-picture");
        flushSync(() => setBusy(kind));
      }
      apply();
      if (!frameId) frameId = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey, true);
      scroll?.classList.remove("is-moving-picture");
      for (const [el, css] of restore) el.style.cssText = css;
      if (started) undo?.();
      stopDrag.current = null;
    };
    const cancel = () => { stop(); setBusy(null); };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      stop();
      if (!started) return;
      // The click that ends a drag is not a click on the picture.
      const noClick = (click: Event) => { click.stopPropagation(); click.preventDefault(); };
      window.addEventListener("click", noClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", noClick, true), 0);
      // One step on screen: the picture lands and the text settles around it together.
      flushSync(() => { done(); setBusy(null); });
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    stopDrag.current?.();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
    stopDrag.current = stop;
  };

  const startMove = (e: ReactPointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || !editable || !figure.current || !wrap.current) return;
    // A finger scrolls the page until the picture is chosen.
    if (e.pointerType === "touch" && !chosen) return;
    const pos = position();
    if (pos === null) return;
    // A picture that is part of a group takes the others along.
    const group = pickedPictures(view().state);
    const parts = (group.includes(pos) ? group : [pos]).map(p => pictureParts(view(), p)).filter((p): p is PictureParts => p !== null);
    const top0 = scroller()?.scrollTop ?? 0;
    // Measured once. Nothing else on the page moves until the pictures are let go.
    const spot = wrap.current.getBoundingClientRect(), column = room();
    const moving = parts.map(p => ({ ...p, from: p.figure.getBoundingClientRect(), w: p.image.offsetWidth, h: p.image.offsetHeight }));
    const outer = parts.map(p => outerBox(p.wrap)!);
    const start = {
      left: Math.min(...outer.map(b => b.left)), top: Math.min(...outer.map(b => b.top)),
      width: Math.max(...outer.map(b => b.right)) - Math.min(...outer.map(b => b.left)), height: Math.max(...outer.map(b => b.bottom)) - Math.min(...outer.map(b => b.top)),
    };
    const others = [...view().dom.querySelectorAll(".note-pic")].filter(w => !parts.some(p => p.wrap === w)).map(w => {
      const r = outerBox(w)!;
      return { x: r.left - column.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top };
    });
    const least = -column.before, most = Math.max(least, column.width + column.after - start.width);
    let by = { x: 0, y: 0 }, copying = false, stays: HTMLElement[] = [];
    const guide = (el: HTMLElement | null, place: Record<string, number> | null) => {
      if (!el) return;
      el.style.display = place ? "block" : "none";
      for (const [side, n] of Object.entries(place ?? {})) el.style.setProperty(side, `${n}px`);
    };
    // With Alt held a copy is carried off, so the one it came from is shown staying behind.
    const showCopy = (on: boolean) => {
      copying = on;
      for (const el of stays) el.remove();
      stays = on ? moving.map(p => {
        const el = p.figure.cloneNode(true) as HTMLElement, at = p.wrap.getBoundingClientRect(), now = p.figure.getBoundingClientRect();
        el.querySelectorAll(".note-pic-handle, .note-pic-turn, .note-pic-bar, .note-pic-readout").forEach(x => x.remove());
        el.classList.add("is-staying");
        el.style.transform = "";
        el.style.left = `${now.left - by.x - at.left}px`;
        el.style.top = `${now.top - by.y - at.top}px`;
        p.wrap.append(el);
        return el;
      }) : [];
    };
    follow(e, "move", (dx, dy, { line, copy }) => {
      const box = { x: start.left - column.left + dx, y: start.top + dy, w: start.width, h: start.height };
      const to = line ? snapMove(box, column.width, others) : { ...box, guideX: null, guideY: null };
      by = { x: Math.min(Math.max(to.x, least), most) - start.left + column.left, y: to.y - start.top };
      for (const p of moving) {
        p.wrap.classList.add("is-lifted");
        p.figure.style.transform = `translate3d(${by.x}px, ${by.y}px, 0)`;
      }
      if (copy !== copying) showCopy(copy);
      guide(guideX.current, to.guideX === null ? null : { left: to.guideX + column.left - spot.left, top: to.y - spot.top - 120, height: start.height + 240 });
      guide(guideY.current, to.guideY === null ? null : { top: to.guideY - spot.top });
    }, () => {
      const scrolled = (scroller()?.scrollTop ?? 0) - top0;
      landPictures(view(), moving.map(p => ({
        pos: p.pos,
        at: { left: p.from.left + by.x, top: p.from.top + by.y - scrolled },
        attrs: { width: p.w, height: view().state.doc.nodeAt(p.pos)?.attrs.height ? p.h : null },
      })), copying);
    }, () => {
      for (const el of stays) el.remove();
      for (const p of moving) { p.wrap.classList.remove("is-lifted"); p.figure.style.transform = ""; }
    });
  };

  const say = (text: string) => { if (readout.current) readout.current.textContent = text; };

  const startResize = (e: ReactPointerEvent, handle: Handle) => {
    if (e.button !== 0 || !e.isPrimary || !image.current || !figure.current || !wrap.current) return;
    e.stopPropagation();
    const fig = figure.current, img = image.current;
    const spot = wrap.current.getBoundingClientRect(), at = fig.getBoundingClientRect(), column = room();
    const start: Box = { x: at.left - spot.left, y: at.top - spot.top, w: img.offsetWidth, h: img.offsetHeight };
    const most = loose ? column.before + column.width + column.after : column.width;
    // A centred picture grows on both sides, so the edge stays under the pointer.
    const both = !loose && (align === "center" || align === "full") ? 2 : 1;
    const crops = handle.length === 1 || Boolean(node.attrs.height);
    let box = start;
    follow(e, "size", (dx, dy) => {
      box = resizeTurned(start, handle, dx * both, dy, rotate, most);
      img.style.width = `${box.w}px`;
      img.style.height = `${box.h}px`;
      if (loose) { fig.style.left = `${box.x}px`; fig.style.top = `${box.y}px`; }
      say(`${Math.round(box.w)} × ${Math.round(box.h)}`);
    }, () => {
      const pos = position();
      if (pos === null) return;
      const size = { width: Math.round(box.w), height: crops ? Math.round(box.h) : null };
      if (!loose) { change({ ...size, align: align === "full" ? "center" : align }); return; }
      const now = wrap.current!.getBoundingClientRect();
      placePicture(view(), pos, { left: now.left + box.x, top: now.top + box.y }, size);
    });
  };

  const startTurn = (e: ReactPointerEvent) => {
    const frameEl = image.current?.parentElement;
    if (e.button !== 0 || !e.isPrimary || !frameEl) return;
    e.stopPropagation();
    const r = frameEl.getBoundingClientRect(), middle = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const angle = (x: number, y: number) => Math.atan2(y - middle.y, x - middle.x) * 180 / Math.PI;
    const from = { x: e.clientX, y: e.clientY }, first = angle(from.x, from.y);
    let to = rotate;
    follow(e, "turn", (dx, dy, { line }) => {
      to = turnTo(rotate + angle(from.x + dx, from.y + dy) - first, line);
      frameEl.style.rotate = `${to}deg`;
      say(`${to}°`);
    }, () => change({ rotate: to }));
  };

  // The bar sits beside the picture, never on it, unless the picture fills the pane.
  const barShown = selected && editable && !busy && !annotating;
  useLayoutEffect(() => {
    if (!barShown) return;
    const scroll = scroller();
    const put = () => {
      const el = bar.current, fig = figure.current;
      if (!el || !fig || !scroll) return;
      const home = fig.getBoundingClientRect(), box = outerBox(fig.parentElement!)!, area = scroll.getBoundingClientRect(), need = el.offsetHeight + 12;
      const top = box.top - area.top >= need ? box.top - need
        : area.bottom - box.bottom >= need ? box.bottom + 12
        : Math.min(Math.max(area.top, box.top) + 8, box.bottom - need);
      const left = Math.max(area.left + 8, Math.min(box.left, area.right - 20 - el.offsetWidth));
      el.style.transform = `translate(${Math.round(left - home.left)}px, ${Math.round(top - home.top)}px)`;
    };
    put();
    const watch = new ResizeObserver(put);
    if (figure.current) watch.observe(figure.current);
    scroll?.addEventListener("scroll", put, { passive: true });
    return () => { watch.disconnect(); scroll?.removeEventListener("scroll", put); };
  }, [barShown, node.attrs]);

  const addBeside = async () => {
    const added = await pickAndImportNoteImages();
    const pos = position();
    if (!added.length || pos === null) return;
    const gallery = createGalleryData([{ src, alt, caption }, ...added.map(a => ({ src: a.src, alt: a.alt, caption: "" }))], { frame });
    const { tr, schema } = view().state;
    view().dispatch(tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.imageGallery.create(gallery)));
  };
  const toggleCaption = () => {
    change({ showCaption: !showCaption, ...(showCaption ? { caption: "" } : {}) });
    setWritingCaption(!showCaption);
  };
  const openMenu = (x: number, y: number) => {
    select();
    setMenu({ x, y, host: wrap.current?.closest(".editor-pane") ?? document.body });
  };
  const menuItems = (): MenuItem[] => {
    const pos = position() ?? 0;
    return [
      ...(loose ? [
        { section: "place", label: over ? "Move text around it" : "Let text run under it", icon: <WrapText />, testId: "picture-around", onSelect: () => change({ over: !over }) },
        { section: "place", label: "Bring to front", icon: <BringToFront />, testId: "picture-front", onSelect: () => change({ z: pictureLayer(view(), pos, "front") }) },
        { section: "place", label: "Send to back", icon: <SendToBack />, testId: "picture-back", onSelect: () => change({ z: pictureLayer(view(), pos, "back") }) },
        { section: "place", label: "Put in line with the text", icon: <AlignJustify />, testId: "picture-inline", onSelect: () => change({ align: "center", offsetX: 0, offsetY: 0, z: 0, over: false, rotate: 0 }) },
      ] : []),
      { section: "size", label: "Duplicate", shortcut: "Ctrl+D", icon: <Copy />, testId: "picture-duplicate", onSelect: () => duplicatePictures(view()) },
      ...(loose ? [{ section: "size", label: "Turn a quarter", icon: <RotateCw />, testId: "picture-turn", onSelect: () => quarterTurn(view(), pos) }] : []),
      ...(rotate ? [{ section: "size", label: "Set it straight", icon: <RotateCw />, testId: "picture-straight", onSelect: () => change({ rotate: 0 }) }] : []),
      { section: "size", label: "Full width", icon: <MoveHorizontal />, testId: "image-align-full", onSelect: () => change({ align: "full", width: null, height: null, offsetX: 0, offsetY: 0, z: 0, over: false, rotate: 0 }) },
      ...(node.attrs.height ? [{ section: "size", label: "Show the whole picture", icon: <Crop />, testId: "picture-uncrop", onSelect: () => change({ height: null }) }] : []),
      { section: "look", label: NEXT_LOOK[frame], icon: <Frame />, testId: "picture-frame", onSelect: () => change({ frame: nextImageFrame(frame) }) },
      { section: "look", label: showCaption ? "Remove caption" : "Add a caption", icon: <Captions />, testId: "picture-caption", onSelect: toggleCaption },
      { section: "open", label: "Draw on it", icon: <PenLine />, testId: "picture-draw", onSelect: () => setAnnotating(true) },
      { section: "open", label: "View full size", icon: <Expand />, testId: "picture-view", onSelect: () => openImageLightbox(src) },
      { section: "open", label: "Make a gallery…", icon: <ImagePlus />, testId: "image-pair-btn", onSelect: () => void addBeside() },
      { section: "delete", label: "Delete", shortcut: "Del", danger: true, icon: <Trash2 />, testId: "image-delete-btn", onSelect: () => deleteNode() },
    ];
  };

  // Where and how big to draw it.
  const savedW = (node.attrs.width as number | null) ?? null;
  const savedH = (node.attrs.height as number | null) ?? null;
  const imageStyle: CSSProperties = {};
  const figureStyle: CSSProperties = {};
  if (loose) {
    const fit = pane.width && savedW ? fitToPane(node.attrs.offsetX, savedW, pane.width, pane.before, pane.after) : { x: node.attrs.offsetX as number, w: savedW ?? undefined };
    imageStyle.width = fit.w;
    if (savedH) imageStyle.height = savedW && fit.w ? savedH * fit.w / savedW : savedH;
    Object.assign(figureStyle, { left: fit.x, top: node.attrs.offsetY });
  } else {
    imageStyle.width = align === "full" ? "100%" : savedW ?? undefined;
    if (savedH && savedW) imageStyle.aspectRatio = `${savedW} / ${savedH}`;
  }
  if (!imageStyle.height && !imageStyle.aspectRatio) imageStyle.aspectRatio = shapes.get(src);
  if (loose) figureStyle.zIndex = Math.max(1, 10 + (Number(node.attrs.z) || 0)) + (selected ? 20 : 0);

  const state = `${loose ? " is-loose" : ` align-${align}`}${busy === "move" ? " is-lifted" : ""}${busy === "size" ? " is-resizing" : ""}${selected && editable ? " is-selected" : ""}${picked ? " is-picked" : ""}`;
  const quiet = (e: ReactMouseEvent) => { e.preventDefault(); e.stopPropagation(); };

  return (
    <NodeViewWrapper ref={wrap} className={`note-pic is-frame-${frame}${state}`} data-over={over} data-testid="resizable-image-node">
      <div className="note-pic-space" aria-hidden="true" />
      {busy === "move" ? <><span ref={guideX} className="note-pic-guide is-x" /><span ref={guideY} className="note-pic-guide is-y" /></> : null}
      <figure ref={figure} className="note-pic-figure" style={figureStyle} onDragStart={quiet}
        onContextMenu={(e) => { if (!editable) return; quiet(e); openMenu(e.clientX, e.clientY); }}>
        <div className="note-pic-frame" style={rotate ? { rotate: `${rotate}deg` } : undefined} onPointerDown={startMove} onMouseDown={(e) => e.preventDefault()} onClick={(e) => {
            const pos = position();
            if (!editable || pos === null) return;
            if (e.shiftKey) { togglePicture(view(), pos); view().focus(); } else if (!selected) select();
          }}
          onDoubleClick={(e) => { e.stopPropagation(); openImageLightbox(src); }}>
          <img ref={image} src={mediaSrc(src)} alt={alt} draggable={false} className="note-pic-img" style={imageStyle}
            decoding="sync" onLoad={(e) => {
              shapes.set(src, `${e.currentTarget.naturalWidth} / ${e.currentTarget.naturalHeight}`);
              relayoutPictures(editor.view);
            }} />
          {selected && editable && busy !== "move" ? (loose ? ALL_HANDLES : TEXT_HANDLES).map(h =>
            <span key={h} className={`note-pic-handle is-${h}${h.length === 1 ? " is-side" : ""}`} onPointerDown={(e) => startResize(e, h)}
              onDoubleClick={(e) => e.stopPropagation()} data-testid={`image-resize-${h}`} />) : null}
          {selected && editable && loose && busy !== "move" ? (
            <span className="note-pic-turn" title="Turn" onPointerDown={startTurn} onDoubleClick={(e) => { e.stopPropagation(); change({ rotate: 0 }); }} data-testid="image-turn"><RotateCw aria-hidden="true" /></span>
          ) : null}
        </div>

        {showCaption ? (
          <figcaption className="note-pic-caption" contentEditable={false}>
            <input type="text" placeholder="Write a caption" aria-label="Caption" value={caption} readOnly={!editable} autoFocus={writingCaption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
              data-testid="image-caption-input" />
          </figcaption>
        ) : null}

        {barShown ? (
          <div ref={bar} className="note-pic-bar" role="toolbar" aria-label="Picture" contentEditable={false} onMouseDown={quiet} onDoubleClick={quiet} data-testid="image-floating-toolbar">
            <button type="button" aria-pressed={showCaption} onClick={toggleCaption} data-testid="image-caption-toggle">Caption</button>
            <button type="button" onClick={() => setAnnotating(true)} data-testid="image-annotate-btn">Draw</button>
            <button type="button" aria-haspopup="menu" data-testid="image-more-btn"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 6); }}>More</button>
          </div>
        ) : null}
        {busy === "size" || busy === "turn" ? <span ref={readout} className="note-pic-readout" aria-hidden="true" /> : null}
      </figure>

      {menu ? <PopupMenu at={menu} host={menu.host} label="Picture choices" items={menuItems()} onClose={() => setMenu(null)} /> : null}
      {annotating ? (
        <AnnotateModal src={src} onClose={() => setAnnotating(false)} onSave={(url) => { change({ src: url }); setAnnotating(false); }} />
      ) : null}
    </NodeViewWrapper>
  );
}

export const ResizableImage = Node.create({
  name: "image",
  group: "block",
  draggable: true,
  atom: true,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
      title: { default: null },
      width: {
        default: null,
        parseHTML: (el) => {
          const val = el.getAttribute("data-width") ?? el.getAttribute("width");
          return val ? Number(val) : null;
        },
        renderHTML: (attrs) =>
          attrs.width
            ? { "data-width": String(attrs.width), width: String(attrs.width) }
            : {},
      },
      height: {
        default: null,
        parseHTML: (el) => {
          const val =
            el.getAttribute("data-height") ?? el.getAttribute("height");
          return val ? Number(val) : null;
        },
        renderHTML: (attrs) =>
          attrs.height
            ? {
                "data-height": String(attrs.height),
                height: String(attrs.height),
              }
            : {},
      },
      align: {
        default: "center",
        parseHTML: (el) => el.getAttribute("data-align") || "center",
        renderHTML: (attrs) => ({ "data-align": attrs.align || "center" }),
      },
      frame: {
        default: "clean",
        parseHTML: (el) => el.getAttribute("data-frame") || "clean",
        renderHTML: (attrs) =>
          attrs.frame && attrs.frame !== "clean"
            ? { "data-frame": String(attrs.frame) }
            : {},
      },
      offsetX: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("data-offset-x") || 0),
        renderHTML: (attrs) =>
          attrs.offsetX ? { "data-offset-x": String(attrs.offsetX) } : {},
      },
      offsetY: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("data-offset-y") || 0),
        renderHTML: (attrs) =>
          attrs.offsetY ? { "data-offset-y": String(attrs.offsetY) } : {},
      },
      caption: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-caption") || "",
        renderHTML: (attrs) =>
          attrs.caption ? { "data-caption": String(attrs.caption) } : {},
      },
      // Loose pictures: which one is in front, and whether text may run under it.
      z: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("data-z") || 0),
        renderHTML: (attrs) => (attrs.z ? { "data-z": String(attrs.z) } : {}),
      },
      over: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-over") === "true",
        renderHTML: (attrs) => (attrs.over ? { "data-over": "true" } : {}),
      },
      rotate: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("data-rotate") || 0),
        renderHTML: (attrs) => (attrs.rotate ? { "data-rotate": String(attrs.rotate) } : {}),
      },
      showCaption: {
        default: false,
        parseHTML: (el) => Boolean(el.getAttribute("data-caption")),
        renderHTML: () => ({}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "img[src]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes)];
  },

  addCommands() {
    return {
      setImage:
        (options) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: options,
          });
        },
    };
  },

  addProseMirrorPlugins() {
    return [pictureGroupPlugin(), pictureFlowPlugin()];
  },

  addKeyboardShortcuts() {
    const nudge = (dx: number, dy: number) => () => {
      const { selection } = this.editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== this.name || selection.node.attrs.align !== "free") return false;
      const { offsetX, offsetY } = selection.node.attrs;
      changePicture(this.editor.view, selection.from, { offsetX: offsetX + dx, offsetY: offsetY + dy });
      return true;
    };
    return {
      ArrowLeft: nudge(-1, 0), ArrowRight: nudge(1, 0), ArrowUp: nudge(0, -1), ArrowDown: nudge(0, 1),
      "Shift-ArrowLeft": nudge(-10, 0), "Shift-ArrowRight": nudge(10, 0), "Shift-ArrowUp": nudge(0, -10), "Shift-ArrowDown": nudge(0, 10),
    };
  },

  addNodeView() {
    // The picture handles its own pointer: the editor's drag and drop only knows places between lines.
    return ReactNodeViewRenderer(PictureView, { stopEvent: () => true });
  },
});
