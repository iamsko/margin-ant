import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { mediaSrc } from "../lib/mediaSrc";
import type { LightboxImage } from "../lib/noteImageImport";

interface ImageLightboxProps {
  images: LightboxImage[];
  initialIndex: number;
  open: boolean;
  onClose: () => void;
}

export function ImageLightbox({
  images,
  initialIndex,
  open,
  onClose,
}: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setIndex(Math.max(0, Math.min(images.length - 1, initialIndex)));
    setZoomed(false);
  }, [initialIndex, open, images.length]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && images.length > 0 && !dialog.open) {
      dialog.showModal();
    } else if ((!open || images.length === 0) && dialog.open) {
      dialog.close();
    }
  }, [open, images.length]);

  // Fallback light-dismiss for engines without <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    const onCloseEvent = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", onCloseEvent);

    const hasClosedBy = "closedBy" in HTMLDialogElement.prototype;
    let pressedOnDialog = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOnDialog = e.target === dialog;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!hasClosedBy && pressedOnDialog && e.target === dialog) {
        dialog.close();
      }
      pressedOnDialog = false;
    };
    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);

    return () => {
      dialog.removeEventListener("close", onCloseEvent);
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || images.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setZoomed(false);
        setIndex((i) => (i - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setZoomed(false);
        setIndex((i) => (i + 1) % images.length);
      } else if (e.key === " " || e.key === "z") {
        e.preventDefault();
        setZoomed((z) => !z);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, images.length]);

  const current = images[index];

  return (
    <dialog
      ref={dialogRef}
      className="folio-lightbox"
      aria-label="Image viewer"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      {current ? (
        <div className="folio-lightbox-shell">
          <div className="folio-lightbox-bar">
            <span className="folio-lightbox-count">
              {images.length > 1 ? `${index + 1} / ${images.length}` : current.alt || "Image"}
            </span>
            <div className="folio-lightbox-actions">
              <button
                type="button"
                className="folio-lightbox-btn"
                title={zoomed ? "Fit to screen" : "Zoom in"}
                aria-label={zoomed ? "Fit to screen" : "Zoom in"}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
              </button>
              <button
                type="button"
                className="folio-lightbox-btn"
                title="Close (Esc)"
                aria-label="Close image viewer"
                autoFocus
                onClick={() => dialogRef.current?.close()}
              >
                <X size={17} />
              </button>
            </div>
          </div>

          <div
            className={`folio-lightbox-stage${zoomed ? " is-zoomed" : ""}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) dialogRef.current?.close();
            }}
          >
            {images.length > 1 ? (
              <button
                type="button"
                className="folio-lightbox-nav folio-lightbox-prev"
                aria-label="Previous image"
                onClick={() => {
                  setZoomed(false);
                  setIndex((i) => (i - 1 + images.length) % images.length);
                }}
              >
                <ChevronLeft size={22} />
              </button>
            ) : null}

            <img
              src={mediaSrc(current.src)}
              alt={current.alt}
              className="folio-lightbox-img"
              onClick={() => setZoomed((z) => !z)}
              draggable={false}
            />

            {images.length > 1 ? (
              <button
                type="button"
                className="folio-lightbox-nav folio-lightbox-next"
                aria-label="Next image"
                onClick={() => {
                  setZoomed(false);
                  setIndex((i) => (i + 1) % images.length);
                }}
              >
                <ChevronRight size={22} />
              </button>
            ) : null}
          </div>

          {current.caption ? (
            <p className="folio-lightbox-caption">{current.caption}</p>
          ) : null}

          {images.length > 1 ? (
            <div className="folio-lightbox-strip" aria-label="All images in this note">
              {images.map((img, i) => (
                <button
                  key={`${img.src}-${i}`}
                  type="button"
                  className={`folio-lightbox-thumb${i === index ? " is-active" : ""}`}
                  aria-label={`View image ${i + 1}`}
                  onClick={() => {
                    setZoomed(false);
                    setIndex(i);
                  }}
                >
                  <img src={mediaSrc(img.src)} alt="" draggable={false} />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
