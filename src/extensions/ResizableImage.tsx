import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Expand,
  Frame,
  GripVertical,
  ImagePlus,
  MessageSquareText,
  PanelLeft,
  PanelRight,
  PenLine,
  Trash2,
} from "lucide-react";
import { AnnotateModal } from "../components/AnnotateModal";
import { confirmRemoval } from "../components/HoldDelete";
import { mediaSrc } from "../lib/mediaSrc";
import {
  createGalleryData,
  IMAGE_WIDTH_PRESETS,
  isImageFrame,
  nextImageFrame,
  snapImageWidth,
  type ImageFrame,
} from "../lib/imageGalleryModel";
import {
  importNoteImageFiles,
  openImageLightbox,
  pickAndImportNoteImages,
} from "../lib/noteImageImport";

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
        frame?: ImageFrame;
        offsetX?: number;
        offsetY?: number;
        caption?: string;
      }) => ReturnType;
    };
  }
}

const FRAME_LABELS: Record<ImageFrame, string> = {
  clean: "Clean",
  framed: "Framed",
  lifted: "Lifted",
};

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
  const align = ((node.attrs.align as ImageAlign) || "center") as ImageAlign;
  const frame: ImageFrame = isImageFrame(node.attrs.frame) ? node.attrs.frame : "clean";
  const caption = (node.attrs.caption as string) || "";
  const showCaption = Boolean(node.attrs.showCaption) || caption.length > 0;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [liveResize, setLiveResize] = useState<{ w: number; pct: number; snapped: boolean } | null>(null);
  const [editingCaption, setEditingCaption] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [fileDropOver, setFileDropOver] = useState(false);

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

  const getContainerWidth = (): number => {
    const pm = wrapperRef.current?.closest(".ProseMirror") as HTMLElement | null;
    if (pm) {
      const style = window.getComputedStyle(pm);
      const pad = parseFloat(style.paddingLeft || "0") + parseFloat(style.paddingRight || "0");
      return Math.max(320, Math.round(pm.clientWidth - pad));
    }
    return 720;
  };

  const startEdgeResize = (e: ReactMouseEvent, side: "left" | "right") => {
    e.preventDefault();
    e.stopPropagation();

    const imgEl = imgRef.current;
    if (!imgEl) return;

    const rect = imgEl.getBoundingClientRect();
    const containerW = getContainerWidth();
    const startX = e.clientX;
    const startW = Math.max(120, Math.round(rect.width));
    // Centered images grow symmetrically from both edges so resizing feels balanced.
    const multiplier = align === "center" ? 2 : 1;

    let finalW = startW;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const delta = side === "right" ? dx : -dx;
      const rawW = startW + delta * multiplier;
      const snapped = ev.shiftKey
        ? { width: Math.max(120, Math.min(containerW, Math.round(rawW))), snappedPct: null }
        : snapImageWidth(rawW, containerW);
      finalW = snapped.width;
      const pct = Math.min(100, Math.max(10, Math.round((finalW / containerW) * 100)));
      setLiveResize({ w: finalW, pct, snapped: snapped.snappedPct !== null });
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLiveResize(null);
      if (finalW >= containerW - 8) {
        updateAttributes({ width: null, height: null, align: "full", offsetX: 0, offsetY: 0 });
      } else {
        updateAttributes({
          width: finalW,
          height: null,
          align: align === "full" ? "center" : align,
          offsetX: 0,
          offsetY: 0,
        });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const applySizePreset = (pct: number) => {
    if (pct >= 100) {
      updateAttributes({ align: "full", width: null, height: null, offsetX: 0, offsetY: 0 });
      return;
    }
    const containerW = getContainerWidth();
    const nextW = Math.max(160, Math.round((containerW * pct) / 100));
    updateAttributes({
      width: nextW,
      height: null,
      align: align === "full" ? "center" : align,
      offsetX: 0,
      offsetY: 0,
    });
  };

  /** Upgrade this single image + newly added images into a clean side-by-side Gallery. */
  const upgradeToGalleryWith = (added: Array<{ src: string; alt: string }>) => {
    if (added.length === 0 || typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    const gallery = createGalleryData(
      [
        { src, alt, caption },
        ...added.map((a) => ({ src: a.src, alt: a.alt, caption: "" })),
      ],
      { frame }
    );
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        const galleryNode = editor.schema.nodes.imageGallery?.create(gallery);
        if (!galleryNode) return false;
        tr.replaceWith(pos, pos + node.nodeSize, galleryNode);
        return true;
      })
      .run();
  };

  const handlePairMore = async () => {
    const added = await pickAndImportNoteImages();
    upgradeToGalleryWith(added);
  };

  const handleFileDragOver = (e: ReactDragEvent) => {
    const hasFiles = Array.from(e.dataTransfer?.types ?? []).includes("Files");
    if (hasFiles) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      if (!fileDropOver) setFileDropOver(true);
    }
  };

  const handleFileDragLeave = (e: ReactDragEvent) => {
    if (!wrapperRef.current?.contains(e.relatedTarget as globalThis.Node | null)) {
      setFileDropOver(false);
    }
  };

  const handleFileDrop = async (e: ReactDragEvent) => {
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const hasImage = Array.from(files).some((f) => f.type.startsWith("image/"));
      if (hasImage) {
        e.preventDefault();
        e.stopPropagation();
        setFileDropOver(false);
        const imported = await importNoteImageFiles(files);
        upgradeToGalleryWith(imported);
      }
    }
  };

  const displayW = liveResize ? liveResize.w : width;
  const currentPct = (() => {
    if (align === "full") return 100;
    if (!displayW) return null;
    const cw = getContainerWidth();
    return Math.round((displayW / cw) * 100);
  })();

  const figureStyle: React.CSSProperties = {
    width: align === "full" ? "100%" : displayW ? `${displayW}px` : undefined,
  };

  const imgStyle: React.CSSProperties = {
    width: align === "full" ? "100%" : displayW ? `${displayW}px` : undefined,
    height: "auto",
  };

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={`folio-image-node align-${align} is-frame-${frame}${selected ? " is-selected" : ""}${liveResize ? " is-resizing" : ""}${fileDropOver ? " is-drop-target" : ""}`}
      data-testid="resizable-image-node"
    >
      <figure
        className="folio-image-figure"
        style={figureStyle}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={(e) => void handleFileDrop(e)}
      >
        <div
          className={`folio-media-bar folio-image-toolbar${selected ? " is-visible" : ""}`}
          contentEditable={false}
          onMouseDown={stopTbMouseDown}
          data-testid="image-floating-toolbar"
        >
          <span
            className="img-tb-btn img-tb-drag"
            data-drag-handle=""
            title="Drag image to move it in the note"
            aria-label="Drag to move image"
            data-testid="image-drag-handle"
          >
            <GripVertical size={13} />
          </span>

          <span className="img-tb-sep" />

          {/* Editorial size presets */}
          <div className="img-tb-seg" role="group" aria-label="Image size">
            {IMAGE_WIDTH_PRESETS.map((preset) => {
              const isActive =
                (preset.pct === 100 && align === "full") ||
                (currentPct !== null &&
                  preset.pct < 100 &&
                  Math.abs(currentPct - preset.pct) <= 6);
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`img-tb-btn img-tb-num${isActive ? " is-active" : ""}`}
                  title={`Size: ${preset.pct}%`}
                  onClick={() => applySizePreset(preset.pct)}
                  data-testid={preset.pct === 100 ? "image-align-full" : `image-size-${preset.id}`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <span className="img-tb-sep" />

          <button
            type="button"
            className={`img-tb-btn${align === "left" ? " is-active" : ""}`}
            title="Align Left"
            aria-label="Align Left"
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
            onClick={() => updateAttributes({ align: "right" })}
            data-testid="image-align-right"
          >
            <AlignRight size={13} />
          </button>
          <button
            type="button"
            className={`img-tb-btn${align === "float-left" ? " is-active" : ""}`}
            title="Wrap text on right"
            aria-label="Float Left"
            onClick={() =>
              updateAttributes({
                align: "float-left",
                width: width ?? Math.round(getContainerWidth() * 0.42),
              })
            }
            data-testid="image-align-float-left"
          >
            <PanelLeft size={13} />
          </button>
          <button
            type="button"
            className={`img-tb-btn${align === "float-right" ? " is-active" : ""}`}
            title="Wrap text on left"
            aria-label="Float Right"
            onClick={() =>
              updateAttributes({
                align: "float-right",
                width: width ?? Math.round(getContainerWidth() * 0.42),
              })
            }
            data-testid="image-align-float-right"
          >
            <PanelRight size={13} />
          </button>

          <span className="img-tb-sep" />

          <button
            type="button"
            className={`img-tb-btn${frame !== "clean" ? " is-active" : ""}`}
            title={`Style: ${FRAME_LABELS[frame]} (click to cycle)`}
            aria-label={`Style: ${FRAME_LABELS[frame]}`}
            onClick={() => updateAttributes({ frame: nextImageFrame(frame) })}
          >
            <Frame size={13} />
          </button>

          <button
            type="button"
            className="img-tb-btn img-tb-accent"
            title="Add more photos beside this one (creates a gallery)"
            aria-label="Add photos beside this image"
            onClick={() => void handlePairMore()}
            data-testid="image-pair-btn"
          >
            <ImagePlus size={13} />
          </button>

          <button
            type="button"
            className={`img-tb-btn${showCaption ? " is-active" : ""}`}
            title="Caption"
            aria-label="Toggle Caption"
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
            title="Draw on photo"
            aria-label="Draw on this picture"
            onClick={() => setAnnotating(true)}
            data-testid="image-annotate-btn"
          >
            <PenLine size={13} />
          </button>

          <button
            type="button"
            className="img-tb-btn"
            title="View full size"
            aria-label="View full size"
            onClick={() => openImageLightbox(src)}
          >
            <Expand size={13} />
          </button>

          <button
            type="button"
            className="img-tb-btn is-danger"
            title="Delete Image"
            aria-label="Delete Image"
            onClick={async () => {
              if (await confirmRemoval("Delete image?")) deleteNode();
            }}
            data-testid="image-delete-btn"
          >
            <Trash2 size={13} />
          </button>
        </div>

        <div
          className="folio-image-frame"
          onClick={selectThisNode}
          onDoubleClick={(e) => {
            e.stopPropagation();
            openImageLightbox(src);
          }}
        >
          <img
            ref={imgRef}
            src={mediaSrc(src)}
            alt={alt}
            style={imgStyle}
            draggable={false}
            className="folio-image-el"
          />

          {/* Sleek Notion/Craft-style side resize rails */}
          <span
            className="img-rail img-rail-l"
            onMouseDown={(e) => startEdgeResize(e, "left")}
            title="Drag to resize (hold Shift for free width)"
            data-testid="image-resize-w"
          />
          <span
            className="img-rail img-rail-r"
            onMouseDown={(e) => startEdgeResize(e, "right")}
            title="Drag to resize (hold Shift for free width)"
            data-testid="image-resize-e"
          />

          {liveResize ? (
            <div
              className={`img-size-pill${liveResize.snapped ? " is-snapped" : ""}`}
              contentEditable={false}
            >
              {liveResize.pct}% · {liveResize.w}px
            </div>
          ) : null}

          {fileDropOver ? (
            <div className="folio-gallery-drop-badge" contentEditable={false}>
              Drop to pair side-by-side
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
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  (e.target as HTMLInputElement).blur();
                }
              }}
              data-testid="image-caption-input"
            />
          </figcaption>
        ) : null}
      </figure>

      {annotating ? (
        <AnnotateModal
          src={src}
          onClose={() => setAnnotating(false)}
          onSave={(url) => {
            updateAttributes({ src: url });
            setAnnotating(false);
          }}
        />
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
            "button, input, .folio-media-bar, .img-rail, .folio-image-caption"
          )
        ) {
          return true;
        }
        return false;
      },
    });
  },
});
