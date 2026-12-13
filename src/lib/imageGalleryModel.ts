// Pure data model & helpers for note image placement and multi-image galleries.
// No React or TipTap imports so everything here can be unit-tested directly.

export type ImageFrame = "clean" | "framed" | "lifted";
export type GalleryLayout = "grid" | "row" | "masonry" | "filmstrip";
export type GalleryAspect = "auto" | "4:3" | "1:1" | "3:4" | "16:9";
export type GalleryGap = "tight" | "normal" | "airy";

export interface GalleryItem {
  id: string;
  src: string;
  alt: string;
  caption: string;
}

export interface GalleryData {
  layout: GalleryLayout;
  columns: number;
  aspect: GalleryAspect;
  frame: ImageFrame;
  gap: GalleryGap;
  caption: string;
  items: GalleryItem[];
}

export const IMAGE_FRAMES: readonly ImageFrame[] = ["clean", "framed", "lifted"];
export const GALLERY_LAYOUTS: readonly GalleryLayout[] = ["row", "grid", "masonry", "filmstrip"];
export const GALLERY_ASPECTS: readonly GalleryAspect[] = ["auto", "4:3", "1:1", "3:4", "16:9"];
export const GALLERY_GAPS: readonly GalleryGap[] = ["tight", "normal", "airy"];

export const IMAGE_WIDTH_PRESETS = [
  { id: "sm", label: "S", pct: 35 },
  { id: "md", label: "M", pct: 60 },
  { id: "lg", label: "L", pct: 85 },
  { id: "full", label: "Full", pct: 100 },
] as const;

export function makeGalleryItemId(): string {
  return (
    Math.random().toString(36).slice(2, 8) +
    Date.now().toString(36).slice(-4)
  );
}

export function isImageFrame(v: unknown): v is ImageFrame {
  return typeof v === "string" && (IMAGE_FRAMES as readonly string[]).includes(v);
}

export function nextImageFrame(frame: ImageFrame): ImageFrame {
  const idx = IMAGE_FRAMES.indexOf(frame);
  return IMAGE_FRAMES[(idx + 1) % IMAGE_FRAMES.length];
}

export function isGalleryLayout(v: unknown): v is GalleryLayout {
  return typeof v === "string" && (GALLERY_LAYOUTS as readonly string[]).includes(v);
}

export function isGalleryAspect(v: unknown): v is GalleryAspect {
  return typeof v === "string" && (GALLERY_ASPECTS as readonly string[]).includes(v);
}

export function isGalleryGap(v: unknown): v is GalleryGap {
  return typeof v === "string" && (GALLERY_GAPS as readonly string[]).includes(v);
}

export function clampColumns(n: unknown, itemCount = 3): number {
  const fallback = itemCount <= 2 ? 2 : itemCount === 4 ? 2 : 3;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.max(2, Math.min(4, Math.round(n)));
}

/** Pick an aesthetic default layout based on how many photos were added at once. */
export function defaultGalleryForCount(count: number): Pick<GalleryData, "layout" | "columns" | "aspect"> {
  if (count <= 2) {
    return { layout: "row", columns: 2, aspect: "auto" };
  }
  if (count === 3) {
    return { layout: "row", columns: 3, aspect: "4:3" };
  }
  if (count === 4) {
    return { layout: "grid", columns: 2, aspect: "4:3" };
  }
  if (count <= 6) {
    return { layout: "grid", columns: 3, aspect: "4:3" };
  }
  return { layout: "masonry", columns: 3, aspect: "auto" };
}

export function createGalleryData(
  items: Array<Pick<GalleryItem, "src"> & Partial<Omit<GalleryItem, "src">>>,
  overrides?: Partial<Omit<GalleryData, "items">>
): GalleryData {
  const normalized: GalleryItem[] = items
    .filter((item) => typeof item.src === "string" && item.src.trim().length > 0)
    .map((item) => ({
      id: item.id && item.id.trim() ? item.id : makeGalleryItemId(),
      src: item.src.trim(),
      alt: typeof item.alt === "string" ? item.alt : "",
      caption: typeof item.caption === "string" ? item.caption : "",
    }));

  const defaults = defaultGalleryForCount(normalized.length);

  return {
    layout: overrides?.layout && isGalleryLayout(overrides.layout) ? overrides.layout : defaults.layout,
    columns: clampColumns(overrides?.columns ?? defaults.columns, normalized.length),
    aspect: overrides?.aspect && isGalleryAspect(overrides.aspect) ? overrides.aspect : defaults.aspect,
    frame: overrides?.frame && isImageFrame(overrides.frame) ? overrides.frame : "clean",
    gap: overrides?.gap && isGalleryGap(overrides.gap) ? overrides.gap : "normal",
    caption: typeof overrides?.caption === "string" ? overrides.caption : "",
    items: normalized,
  };
}

export function parseGalleryData(raw: unknown): GalleryData {
  if (!raw || typeof raw !== "object") {
    return createGalleryData([]);
  }
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: GalleryItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const src = typeof rec.src === "string" ? rec.src.trim() : "";
    if (!src) continue;
    items.push({
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id : makeGalleryItemId(),
      src,
      alt: typeof rec.alt === "string" ? rec.alt : "",
      caption: typeof rec.caption === "string" ? rec.caption : "",
    });
  }

  return createGalleryData(items, {
    layout: isGalleryLayout(obj.layout) ? obj.layout : undefined,
    columns: typeof obj.columns === "number" ? obj.columns : undefined,
    aspect: isGalleryAspect(obj.aspect) ? obj.aspect : undefined,
    frame: isImageFrame(obj.frame) ? obj.frame : undefined,
    gap: isGalleryGap(obj.gap) ? obj.gap : undefined,
    caption: typeof obj.caption === "string" ? obj.caption : "",
  });
}

/** Reorder an item inside a gallery, returning a new array. */
export function moveGalleryItem(items: readonly GalleryItem[], fromIndex: number, toIndex: number): GalleryItem[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items.slice();
  }
  const next = items.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/** Remove an item by id, returning the remaining items. */
export function removeGalleryItem(items: readonly GalleryItem[], id: string): GalleryItem[] {
  return items.filter((item) => item.id !== id);
}

/** Snap a pixel width to clean editorial percentage stops when within threshold. */
export function snapImageWidth(
  rawPx: number,
  containerPx: number,
  thresholdPx = 14
): { width: number; snappedPct: number | null } {
  const safeContainer = Math.max(240, containerPx);
  const clamped = Math.max(120, Math.min(Math.round(safeContainer), Math.round(rawPx)));
  const stops = [25, 35, 50, 60, 75, 85, 100];
  for (const pct of stops) {
    const target = Math.round((safeContainer * pct) / 100);
    if (Math.abs(clamped - target) <= thresholdPx) {
      return { width: target, snappedPct: pct };
    }
  }
  return { width: clamped, snappedPct: null };
}

export function aspectRatioCss(aspect: GalleryAspect): string | undefined {
  switch (aspect) {
    case "4:3":
      return "4 / 3";
    case "1:1":
      return "1 / 1";
    case "3:4":
      return "3 / 4";
    case "16:9":
      return "16 / 9";
    case "auto":
    default:
      return undefined;
  }
}
