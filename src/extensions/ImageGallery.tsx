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
  ArrowLeft,
  ArrowRight,
  Columns2,
  Expand,
  Film,
  Frame,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  MessageSquareText,
  PenLine,
  Rows3,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { AnnotateModal } from "../components/AnnotateModal";
import { confirmRemoval } from "../components/HoldDelete";
import { mediaSrc } from "../lib/mediaSrc";
import {
  aspectRatioCss,
  clampColumns,
  createGalleryData,
  GALLERY_ASPECTS,
  isGalleryAspect,
  isGalleryGap,
  isGalleryLayout,
  isImageFrame,
  makeGalleryItemId,
  moveGalleryItem,
  nextImageFrame,
  parseGalleryData,
  removeGalleryItem,
  type GalleryAspect,
  type GalleryData,
  type GalleryGap,
  type GalleryItem,
  type GalleryLayout,
  type ImageFrame,
} from "../lib/imageGalleryModel";
import {
  importNoteImageFiles,
  openImageLightbox,
  pickAndImportNoteImages,
} from "../lib/noteImageImport";
import { columnOf } from "./pictureFlow";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    imageGallery: {
      setImageGallery: (data: GalleryData) => ReturnType;
    };
  }
}

const LAYOUT_OPTIONS: Array<{ id: GalleryLayout; label: string; icon: typeof LayoutGrid }> = [
  { id: "row", label: "Strip", icon: Columns2 },
  { id: "grid", label: "Grid", icon: LayoutGrid },
  { id: "masonry", label: "Collage", icon: Rows3 },
  { id: "filmstrip", label: "Reel", icon: Film },
];

const FRAME_LABELS: Record<ImageFrame, string> = {
  clean: "Clean",
  framed: "Framed",
  lifted: "Lifted",
};

function ImageGalleryView({
  node,
  updateAttributes,
  selected,
  deleteNode,
  editor,
  getPos,
}: NodeViewProps) {
  const layout: GalleryLayout = isGalleryLayout(node.attrs.layout) ? node.attrs.layout : "row";
  const items: GalleryItem[] = Array.isArray(node.attrs.items) ? (node.attrs.items as GalleryItem[]) : [];
  const columns = clampColumns(node.attrs.columns, items.length);
  const aspect: GalleryAspect = isGalleryAspect(node.attrs.aspect) ? node.attrs.aspect : "auto";
  const frame: ImageFrame = isImageFrame(node.attrs.frame) ? node.attrs.frame : "clean";
  const gap: GalleryGap = isGalleryGap(node.attrs.gap) ? node.attrs.gap : "normal";
  const caption = typeof node.attrs.caption === "string" ? node.attrs.caption : "";
  const [showCaption, setShowCaption] = useState(caption.length > 0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [fileDropOver, setFileDropOver] = useState(false);
  const [annotatingItem, setAnnotatingItem] = useState<GalleryItem | null>(null);
  const [editingItemCaption, setEditingItemCaption] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (caption.length > 0) setShowCaption(true);
  }, [caption]);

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

  const appendImages = (imported: Array<{ src: string; alt: string }>) => {
    if (imported.length === 0) return;
    const nextItems: GalleryItem[] = [
      ...items,
      ...imported.map((img) => ({
        id: makeGalleryItemId(),
        src: img.src,
        alt: img.alt,
        caption: "",
      })),
    ];
    updateAttributes({ items: nextItems });
  };

  const handleAddPhotos = async () => {
    const imported = await pickAndImportNoteImages();
    appendImages(imported);
  };

  const handleRemoveItem = (id: string) => {
    const remaining = removeGalleryItem(items, id);
    if (remaining.length === 0) {
      deleteNode();
      return;
    }
    if (remaining.length === 1 && typeof getPos === "function") {
      // Unwrap cleanly back to a single editorial image
      const pos = getPos();
      if (typeof pos === "number") {
        const lone = remaining[0];
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            const imgNode = editor.schema.nodes.image.create({
              src: lone.src,
              alt: lone.alt,
              caption: lone.caption || caption,
              frame,
              align: "center",
            });
            tr.replaceWith(pos, pos + node.nodeSize, imgNode);
            return true;
          })
          .run();
        return;
      }
    }
    updateAttributes({ items: remaining });
  };

  const handleExtractItem = (item: GalleryItem) => {
    if (typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    const remaining = removeGalleryItem(items, item.id);
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        const imgNode = editor.schema.nodes.image.create({
          src: item.src,
          alt: item.alt,
          caption: item.caption,
          frame,
          align: "center",
        });
        if (remaining.length === 0) {
          tr.replaceWith(pos, pos + node.nodeSize, imgNode);
        } else if (remaining.length === 1) {
          const first = remaining[0];
          const firstNode = editor.schema.nodes.image.create({
            src: first.src,
            alt: first.alt,
            caption: first.caption,
            frame,
            align: "center",
          });
          tr.replaceWith(pos, pos + node.nodeSize, [firstNode, imgNode]);
        } else {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, items: remaining });
          tr.insert(pos + node.nodeSize, imgNode);
        }
        return true;
      })
      .run();
  };

  /** Turns every photo into a loose picture where it lies now, to be moved about freely. */
  const breakApart = () => {
    const pos = typeof getPos === "function" ? getPos() : null;
    const shell = containerRef.current;
    if (typeof pos !== "number" || !shell) return;
    const column = columnOf(editor.view), top = shell.getBoundingClientRect().top;
    const tiles = shell.querySelectorAll<HTMLImageElement>(".folio-gallery-tile img");
    const pictures = items.map((item, i) => {
      const box = tiles[i]?.getBoundingClientRect();
      return editor.schema.nodes.image.create({
        src: item.src, alt: item.alt, caption: item.caption, frame, align: "free",
        width: Math.round(box?.width ?? 240), height: box && layout !== "masonry" ? Math.round(box.height) : null,
        offsetX: Math.round((box?.left ?? column.left) - column.left), offsetY: Math.round((box?.top ?? top) - top),
      });
    });
    editor.view.dispatch(editor.state.tr.replaceWith(pos, pos + node.nodeSize, pictures));
  };

  const handleUpdateItem = (id: string, patch: Partial<GalleryItem>) => {
    updateAttributes({
      items: items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    });
  };

  const handleContainerDragOver = (e: ReactDragEvent) => {
    const hasFiles = Array.from(e.dataTransfer?.types ?? []).includes("Files");
    if (hasFiles) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      if (!fileDropOver) setFileDropOver(true);
    }
  };

  const handleContainerDragLeave = (e: ReactDragEvent) => {
    if (!containerRef.current?.contains(e.relatedTarget as globalThis.Node | null)) {
      setFileDropOver(false);
    }
  };

  const handleContainerDrop = async (e: ReactDragEvent) => {
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const hasImage = Array.from(files).some((f) => f.type.startsWith("image/"));
      if (hasImage) {
        e.preventDefault();
        e.stopPropagation();
        setFileDropOver(false);
        const imported = await importNoteImageFiles(files);
        appendImages(imported);
      }
    }
  };

  const cycleAspect = () => {
    const idx = GALLERY_ASPECTS.indexOf(aspect);
    const next = GALLERY_ASPECTS[(idx + 1) % GALLERY_ASPECTS.length];
    updateAttributes({ aspect: next });
  };

  const effectiveCols = layout === "row" ? Math.min(4, Math.max(2, items.length)) : columns;
  const tileAspect = layout === "masonry" ? undefined : aspectRatioCss(aspect);

  return (
    <NodeViewWrapper
      className={`folio-gallery-node is-frame-${frame} is-gap-${gap}${selected ? " is-selected" : ""}${fileDropOver ? " is-drop-target" : ""}`}
      data-testid="image-gallery-node"
    >
      <div
        ref={containerRef}
        className="folio-gallery-shell"
        onClick={selectThisNode}
        onDragOver={handleContainerDragOver}
        onDragLeave={handleContainerDragLeave}
        onDrop={(e) => void handleContainerDrop(e)}
      >
        {/* Floating editorial toolbar — shown when selected or hovered */}
        <div
          className={`folio-media-bar folio-gallery-bar${selected ? " is-visible" : ""}`}
          contentEditable={false}
          onMouseDown={stopTbMouseDown}
          data-testid="gallery-toolbar"
        >
          <span
            className="img-tb-btn img-tb-drag"
            data-drag-handle=""
            title="Drag gallery to another spot in the note"
          >
            <GripVertical size={13} />
          </span>

          <span className="img-tb-sep" />

          {LAYOUT_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button
                key={opt.id}
                type="button"
                className={`img-tb-btn img-tb-pill${layout === opt.id ? " is-active" : ""}`}
                title={`${opt.label} layout`}
                onClick={() => updateAttributes({ layout: opt.id })}
              >
                <Icon size={13} />
                <span>{opt.label}</span>
              </button>
            );
          })}

          {(layout === "grid" || layout === "masonry") ? (
            <>
              <span className="img-tb-sep" />
              <div className="img-tb-seg" role="group" aria-label="Columns">
                {[2, 3, 4].map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`img-tb-btn img-tb-num${columns === c ? " is-active" : ""}`}
                    title={`${c} columns`}
                    onClick={() => updateAttributes({ columns: c })}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {layout !== "masonry" ? (
            <button
              type="button"
              className="img-tb-btn img-tb-text"
              title="Cycle photo crop ratio"
              onClick={cycleAspect}
            >
              {aspect === "auto" ? "Auto" : aspect}
            </button>
          ) : null}

          <span className="img-tb-sep" />

          <button
            type="button"
            className={`img-tb-btn${frame !== "clean" ? " is-active" : ""}`}
            title={`Style: ${FRAME_LABELS[frame]} (click to cycle)`}
            onClick={() => updateAttributes({ frame: nextImageFrame(frame) })}
          >
            <Frame size={13} />
          </button>

          <button
            type="button"
            className={`img-tb-btn${showCaption ? " is-active" : ""}`}
            title="Gallery caption"
            onClick={() => {
              const next = !showCaption;
              setShowCaption(next);
              if (!next) updateAttributes({ caption: "" });
            }}
          >
            <MessageSquareText size={13} />
          </button>

          <button
            type="button"
            className="img-tb-btn img-tb-accent"
            title="Add more photos to this gallery"
            onClick={() => void handleAddPhotos()}
            data-testid="gallery-add-btn"
          >
            <ImagePlus size={13} />
            <span>Add</span>
          </button>

          {items.length > 1 ? (
            <button type="button" className="img-tb-btn" title="Make each photo a picture you can move anywhere" onClick={breakApart} data-testid="gallery-break-apart">
              <Unlink size={13} />
              <span>Break apart</span>
            </button>
          ) : null}

          <button
            type="button"
            className="img-tb-btn is-danger"
            title="Delete gallery"
            onClick={async () => {
              if (await confirmRemoval("Delete this photo gallery?")) deleteNode();
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>

        {/* Empty drop-ready gallery placeholder */}
        {items.length === 0 ? (
          <button
            type="button"
            className="folio-gallery-empty"
            contentEditable={false}
            onClick={() => void handleAddPhotos()}
          >
            <ImagePlus size={20} />
            <span>Choose photos or drop them here</span>
            <small>Select multiple pictures at once to arrange them cleanly</small>
          </button>
        ) : (
          <div
            className={`folio-gallery-grid layout-${layout}`}
            style={
              {
                "--gallery-cols": String(effectiveCols),
              } as React.CSSProperties
            }
          >
            {items.map((item, idx) => (
              <figure
                key={item.id}
                className={`folio-gallery-tile${dragIndex === idx ? " is-dragging" : ""}${overIndex === idx && dragIndex !== null && dragIndex !== idx ? " is-drag-over" : ""}`}
                draggable
                onDragStart={(e) => {
                  e.stopPropagation();
                  setDragIndex(idx);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", item.id);
                }}
                onDragOver={(e) => {
                  if (dragIndex === null) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  if (overIndex !== idx) setOverIndex(idx);
                }}
                onDrop={(e) => {
                  if (dragIndex === null) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (dragIndex !== idx) {
                    updateAttributes({ items: moveGalleryItem(items, dragIndex, idx) });
                  }
                  setDragIndex(null);
                  setOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setOverIndex(null);
                }}
              >
                <div
                  className="folio-gallery-media"
                  style={tileAspect ? { aspectRatio: tileAspect } : undefined}
                >
                  <img
                    src={mediaSrc(item.src)}
                    alt={item.alt}
                    className="folio-gallery-img"
                    draggable={false}
                    loading="lazy"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      openImageLightbox(item.src);
                    }}
                  />

                  <div
                    className="folio-tile-actions"
                    contentEditable={false}
                    onMouseDown={stopTbMouseDown}
                  >
                    {idx > 0 ? (
                      <button
                        type="button"
                        className="folio-tile-btn"
                        title="Move earlier"
                        onClick={() => updateAttributes({ items: moveGalleryItem(items, idx, idx - 1) })}
                      >
                        <ArrowLeft size={12} />
                      </button>
                    ) : null}
                    {idx < items.length - 1 ? (
                      <button
                        type="button"
                        className="folio-tile-btn"
                        title="Move later"
                        onClick={() => updateAttributes({ items: moveGalleryItem(items, idx, idx + 1) })}
                      >
                        <ArrowRight size={12} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="folio-tile-btn"
                      title="View full size"
                      onClick={() => openImageLightbox(item.src)}
                    >
                      <Expand size={12} />
                    </button>
                    <button
                      type="button"
                      className="folio-tile-btn"
                      title="Caption this photo"
                      onClick={() =>
                        setEditingItemCaption((cur) => (cur === item.id ? null : item.id))
                      }
                    >
                      <MessageSquareText size={12} />
                    </button>
                    <button
                      type="button"
                      className="folio-tile-btn"
                      title="Draw on photo"
                      onClick={() => setAnnotatingItem(item)}
                    >
                      <PenLine size={12} />
                    </button>
                    <button
                      type="button"
                      className="folio-tile-btn"
                      title="Pop out as standalone image"
                      onClick={() => handleExtractItem(item)}
                    >
                      <Unlink size={12} />
                    </button>
                    <button
                      type="button"
                      className="folio-tile-btn is-danger"
                      title="Remove from gallery"
                      onClick={() => handleRemoveItem(item.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>

                {(item.caption || editingItemCaption === item.id) ? (
                  <figcaption
                    className="folio-tile-caption"
                    contentEditable={false}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={item.caption}
                      placeholder="Caption…"
                      autoFocus={editingItemCaption === item.id}
                      onChange={(e) => handleUpdateItem(item.id, { caption: e.target.value })}
                      onBlur={() => setEditingItemCaption(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "Escape") {
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                    />
                  </figcaption>
                ) : null}
              </figure>
            ))}

            {selected && layout !== "masonry" ? (
              <button
                type="button"
                className="folio-gallery-add-tile"
                contentEditable={false}
                style={tileAspect ? { aspectRatio: tileAspect } : undefined}
                onMouseDown={stopTbMouseDown}
                onClick={() => void handleAddPhotos()}
                title="Add more photos"
              >
                <ImagePlus size={18} />
                <span>Add</span>
              </button>
            ) : null}
          </div>
        )}

        {fileDropOver ? (
          <div className="folio-gallery-drop-badge" contentEditable={false}>
            Drop to add to gallery
          </div>
        ) : null}

        {showCaption ? (
          <div
            className="folio-image-caption"
            contentEditable={false}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              className="folio-image-caption-input"
              placeholder="Write a gallery caption…"
              value={caption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
          </div>
        ) : null}
      </div>

      {annotatingItem ? (
        <AnnotateModal
          src={annotatingItem.src}
          onClose={() => setAnnotatingItem(null)}
          onSave={(url) => {
            handleUpdateItem(annotatingItem.id, { src: url });
            setAnnotatingItem(null);
          }}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

export const ImageGallery = Node.create({
  name: "imageGallery",
  group: "block",
  draggable: true,
  atom: true,

  addAttributes() {
    return {
      layout: { default: "row" },
      columns: { default: 3 },
      aspect: { default: "auto" },
      frame: { default: "clean" },
      gap: { default: "normal" },
      caption: { default: "" },
      items: { default: [] },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="image-gallery"]',
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const raw = el.getAttribute("data-gallery");
          if (!raw) return createGalleryData([]);
          try {
            return parseGalleryData(JSON.parse(raw));
          } catch {
            return createGalleryData([]);
          }
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const payload: GalleryData = {
      layout: node.attrs.layout,
      columns: node.attrs.columns,
      aspect: node.attrs.aspect,
      frame: node.attrs.frame,
      gap: node.attrs.gap,
      caption: node.attrs.caption,
      items: node.attrs.items,
    };
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "image-gallery",
        "data-image-gallery": "true",
        "data-gallery": JSON.stringify(payload),
      }),
    ];
  },

  addCommands() {
    return {
      setImageGallery:
        (data) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: data,
          });
        },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageGalleryView, {
      stopEvent: ({ event }) => {
        const t = event.target as HTMLElement | null;
        if (t?.closest("[data-drag-handle]")) return false;
        if (
          t?.closest(
            "button, input, .folio-media-bar, .folio-tile-actions, .folio-tile-caption, .folio-image-caption, .folio-gallery-tile"
          )
        ) {
          return true;
        }
        return false;
      },
    });
  },
});
