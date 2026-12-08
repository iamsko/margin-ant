import { mediaSrc } from "../lib/mediaSrc";
import { confirmRemoval } from "../components/HoldDelete";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  GripVertical,
  Maximize2,
  MessageSquareText,
  PanelLeft,
  PanelRight,
  PenLine,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { AnnotateModal } from "../components/AnnotateModal";

export type ImageAlign =
  | "left"
  | "center"
  | "right"
  | "float-left"
  | "float-right"
  | "full";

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
        offsetX?: number;
        offsetY?: number;
        caption?: string;
      }) => ReturnType;
    };
  }
}

function ResizableImageView({
  node,
  updateAttributes,
  selected,
  deleteNode,
  editor,
  getPos,
}: NodeViewProps) {
  const src = (node.attrs.src as string) || "";
  const alt = (node.attrs.alt as string) || "";
  const width = (node.attrs.width as number | null) ?? null;
  const height = (node.attrs.height as number | null) ?? null;
  const align = ((node.attrs.align as ImageAlign) || "center") as ImageAlign;
  const offsetX = (node.attrs.offsetX as number) || 0;
  const offsetY = (node.attrs.offsetY as number) || 0;
  const caption = (node.attrs.caption as string) || "";
  const showCaption = Boolean(node.attrs.showCaption) || caption.length > 0;

  const imgRef = useRef<HTMLImageElement | null>(null);
  const [liveSize, setLiveSize] = useState<{ w: number; h: number } | null>(null);
  const [liveOffset, setLiveOffset] = useState<{ x: number; y: number } | null>(null);
  const [editingCaption, setEditingCaption] = useState(false);
  const [annotating, setAnnotating] = useState(false);

  useEffect(() => {
    if (!selected) {
      setEditingCaption(false);
    }
  }, [selected]);

  const selectThisNode = () => {
    if (typeof getPos === "function") {
      const pos = getPos();
      if (typeof pos === "number") {
        editor.commands.setNodeSelection(pos);
      }
    }
  };

  const stopTbMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const startResize = (
    e: ReactMouseEvent,
    mode: "nw" | "ne" | "sw" | "se" | "e" | "s"
  ) => {
    e.preventDefault();
    e.stopPropagation();

    const imgEl = imgRef.current;
    if (!imgEl) return;

    const rect = imgEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = Math.max(48, Math.round(rect.width));
    const startH = Math.max(48, Math.round(rect.height));
    const ratio = startW / Math.max(1, startH);

    let nextW = startW;
    let nextH = startH;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (mode === "e") {
        nextW = Math.max(80, Math.round(startW + dx));
        nextH = startH;
      } else if (mode === "s") {
        nextW = startW;
        nextH = Math.max(60, Math.round(startH + dy));
      } else {
        const horiz = mode === "nw" || mode === "sw" ? -dx : dx;
        const vert = mode === "nw" || mode === "ne" ? -dy : dy;
        nextW = Math.max(80, Math.round(startW + horiz));
        if (ev.shiftKey) {
          nextH = Math.max(60, Math.round(startH + vert));
        } else {
          nextH = Math.max(60, Math.round(nextW / ratio));
        }
      }

      setLiveSize({ w: nextW, h: nextH });
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLiveSize(null);
      updateAttributes({
        width: nextW,
        height: nextH,
      });
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startReposition = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = offsetX;
    const origY = offsetY;

    let nextX = origX;
    let nextY = origY;

    const onMove = (ev: MouseEvent) => {
      nextX = Math.round(origX + (ev.clientX - startX));
      nextY = Math.round(origY + (ev.clientY - startY));
      setLiveOffset({ x: nextX, y: nextY });
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLiveOffset(null);
      updateAttributes({ offsetX: nextX, offsetY: nextY });
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Grab the picture itself and put it anywhere; a plain click still just selects it.
  const startBodyDrag = (e: ReactMouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".img-handle, .folio-image-caption, button, input")) return;
    e.preventDefault();
    selectThisNode();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = offsetX;
    const origY = offsetY;
    let nextX = origX;
    let nextY = origY;
    let moved = false;
    const limit = (v: number) => Math.max(-3000, Math.min(3000, Math.round(v)));
    const onMove = (ev: MouseEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      moved = true;
      nextX = limit(origX + (ev.clientX - startX));
      nextY = limit(origY + (ev.clientY - startY));
      setLiveOffset({ x: nextX, y: nextY });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLiveOffset(null);
      if (moved) updateAttributes({ offsetX: nextX, offsetY: nextY });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const displayW = liveSize ? liveSize.w : width;
  const displayH = liveSize ? liveSize.h : height;
  const tx = liveOffset ? liveOffset.x : offsetX;
  const ty = liveOffset ? liveOffset.y : offsetY;

  const figureStyle: React.CSSProperties = {
    transform: tx || ty ? `translate(${tx}px, ${ty}px)` : undefined,
    width: align === "full" ? "100%" : displayW ? `${displayW}px` : undefined,
  };

  const imgStyle: React.CSSProperties = {
    width: align === "full" ? "100%" : displayW ? `${displayW}px` : undefined,
    height: displayH && align !== "full" ? `${displayH}px` : "auto",
    objectFit: displayW && displayH ? "cover" : undefined,
  };

  return (
    <NodeViewWrapper
      className={`folio-image-node align-${align}${selected ? " is-selected" : ""}`}
      data-testid="resizable-image-node"
    >
      <figure className="folio-image-figure" style={figureStyle}>
        {selected ? (
          <div
            className="folio-image-toolbar"
            contentEditable={false}
            onMouseDown={stopTbMouseDown}
            data-testid="image-floating-toolbar"
          >
            <button
              type="button"
              className="img-tb-btn img-tb-drag"
              title="Drag to reposition"
              aria-label="Drag to reposition image"
              onMouseDown={startReposition}
              data-testid="image-drag-handle"
            >
              <GripVertical size={13} />
            </button>
            <span className="img-tb-sep" />
            <button
              type="button"
              className={`img-tb-btn${align === "left" ? " is-active" : ""}`}
              title="Align Left"
              aria-label="Align Left"
              onMouseDown={stopTbMouseDown}
              onClick={() => updateAttributes({ align: "left" })}
              data-testid="image-align-left"
            >
              <AlignLeft size={13} />
            </button>
            <button
              type="button"
              className={`img-tb-btn${align === "center" ? " is-active" : ""}`}
              title="Align Center"
              aria-label="Align Center"
              onMouseDown={stopTbMouseDown}
              onClick={() => updateAttributes({ align: "center" })}
              data-testid="image-align-center"
            >
              <AlignCenter size={13} />
            </button>
            <button
              type="button"
              className={`img-tb-btn${align === "right" ? " is-active" : ""}`}
              title="Align Right"
              aria-label="Align Right"
              onMouseDown={stopTbMouseDown}
              onClick={() => updateAttributes({ align: "right" })}
              data-testid="image-align-right"
            >
              <AlignRight size={13} />
            </button>
            <button
              type="button"
              className={`img-tb-btn${align === "float-left" ? " is-active" : ""}`}
              title="Float Left"
              aria-label="Float Left"
              onMouseDown={stopTbMouseDown}
              onClick={() => updateAttributes({ align: "float-left" })}
              data-testid="image-align-float-left"
            >
              <PanelLeft size={13} />
            </button>
            <button
              type="button"
              className={`img-tb-btn${align === "float-right" ? " is-active" : ""}`}
              title="Float Right"
              aria-label="Float Right"
              onMouseDown={stopTbMouseDown}
              onClick={() => updateAttributes({ align: "float-right" })}
              data-testid="image-align-float-right"
            >
              <PanelRight size={13} />
            </button>
            <button
              type="button"
              className={`img-tb-btn${align === "full" ? " is-active" : ""}`}
              title="Full Width"
              aria-label="Full Width"
              onMouseDown={stopTbMouseDown}
              onClick={() =>
                updateAttributes({ align: "full", width: null, height: null })
              }
              data-testid="image-align-full"
            >
              <Maximize2 size={13} />
            </button>
            <span className="img-tb-sep" />
            <button
              type="button"
              className={`img-tb-btn${showCaption ? " is-active" : ""}`}
              title="Toggle Caption"
              aria-label="Toggle Caption"
              onMouseDown={stopTbMouseDown}
              onClick={() => {
                const next = !showCaption;
                updateAttributes({
                  showCaption: next,
                  caption: next ? caption : "",
                });
                setEditingCaption(next);
              }}
              data-testid="image-caption-toggle"
            >
              <MessageSquareText size={13} />
            </button>
            <button
              type="button"
              className="img-tb-btn"
              title="Draw on this picture"
              aria-label="Draw on this picture"
              onMouseDown={stopTbMouseDown}
              onClick={() => setAnnotating(true)}
              data-testid="image-annotate-btn"
            >
              <PenLine size={13} />
            </button>
            <button
              type="button"
              className="img-tb-btn"
              title="Reset Size & Position"
              aria-label="Reset Size and Position"
              onMouseDown={stopTbMouseDown}
              onClick={() =>
                updateAttributes({
                  width: null,
                  height: null,
                  offsetX: 0,
                  offsetY: 0,
                  align: "center",
                })
              }
              data-testid="image-reset-btn"
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="img-tb-btn is-danger"
              title="Delete Image"
              aria-label="Delete Image"
              onMouseDown={stopTbMouseDown}
              onClick={async()=>{if(await confirmRemoval("Delete image?"))deleteNode();}}
              data-testid="image-delete-btn"
            >
              <Trash2 size={13} />
            </button>
          </div>
        ) : null}

        <div className="folio-image-frame" onMouseDown={startBodyDrag} onClick={selectThisNode} style={{ cursor: liveOffset ? "grabbing" : "grab" }}>
          <img
            ref={imgRef}
            src={mediaSrc(src)}
            alt={alt}
            style={imgStyle}
            draggable={false}
            className="folio-image-el"
          />

          {selected ? (
            <>
              <span
                className="img-handle img-handle-nw"
                onMouseDown={(e) => startResize(e, "nw")}
                title="Resize (hold Shift for freeform)"
              />
              <span
                className="img-handle img-handle-ne"
                onMouseDown={(e) => startResize(e, "ne")}
                title="Resize (hold Shift for freeform)"
              />
              <span
                className="img-handle img-handle-sw"
                onMouseDown={(e) => startResize(e, "sw")}
                title="Resize (hold Shift for freeform)"
              />
              <span
                className="img-handle img-handle-se"
                onMouseDown={(e) => startResize(e, "se")}
                title="Resize (hold Shift for freeform)"
                data-testid="image-resize-se"
              />
              <span
                className="img-handle img-handle-e"
                onMouseDown={(e) => startResize(e, "e")}
                title="Resize width"
                data-testid="image-resize-e"
              />
              <span
                className="img-handle img-handle-s"
                onMouseDown={(e) => startResize(e, "s")}
                title="Resize height"
                data-testid="image-resize-s"
              />
            </>
          ) : null}

          {liveSize ? (
            <div className="img-size-pill" contentEditable={false}>
              {liveSize.w} × {liveSize.h}
            </div>
          ) : null}
        </div>

        {showCaption ? (
          <figcaption
            className="folio-image-caption"
            contentEditable={false}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              className="folio-image-caption-input"
              placeholder="Write a caption…"
              value={caption}
              autoFocus={editingCaption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              data-testid="image-caption-input"
            />
          </figcaption>
        ) : null}
      </figure>
      {annotating ? (
        <AnnotateModal src={src} onClose={() => setAnnotating(false)} onSave={(url) => { updateAttributes({ src: url }); setAnnotating(false); }} />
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

  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView, {
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest("[data-drag-handle]")) return false;
        if (
          t?.closest(
            "button, input, .folio-image-toolbar, .img-handle, .folio-image-caption"
          )
        ) {
          return true;
        }
        return false;
      },
    });
  },
});
