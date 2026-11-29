// How a space's cover (a picture or a short clip) is framed, and what may become a cover.

/** x and y say which part of an oversized cover stays in view, as percentages. */
export interface CoverFrame { x: number; y: number; zoom: number; fit: "fill" | "whole" }
export interface Size { width: number; height: number }

export const MAX_ZOOM = 4;
export const DEFAULT_FRAME: CoverFrame = { x: 50, y: 50, zoom: 1, fit: "fill" };
export const COVER_IMAGE_TYPES = ["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "avif"];
export const COVER_VIDEO_TYPES = ["mp4", "webm"];

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name.split(/[?#]/)[0])?.[1].toLowerCase() ?? "";

export function coverKind(name: string): "image" | "video" | null {
  const type = extension(name);
  return COVER_IMAGE_TYPES.includes(type) ? "image" : COVER_VIDEO_TYPES.includes(type) ? "video" : null;
}

/** What to tell someone whose computer cannot show the cover they chose. */
export function coverTrouble(name: string, browser: string): string {
  if (coverKind(name) !== "video") return "This computer cannot show that picture. Save it as PNG or JPG and try again.";
  // Linux leaves MP4 playback to an extra package.
  if (browser.includes("Linux") && extension(name) === "mp4") {
    return "This computer needs the package gstreamer1.0-libav to play MP4. Install it, or use a WebM clip.";
  }
  return "This computer cannot play that clip. Try another MP4 (H.264) or WebM clip.";
}

/** Whether the cover can move, so it can be paused. A WebP picture may be animated. */
export const coverMoves = (name: string) => coverKind(name) === "video" || ["gif", "webp"].includes(extension(name));

const within = (value: unknown, low: number, high: number, otherwise: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : otherwise;
const rounded = (value: number) => Math.round(value * 100) / 100;

export function parseFrame(saved: string | null | undefined): CoverFrame {
  try {
    const value = JSON.parse(saved ?? "") as Partial<CoverFrame>;
    return {
      x: within(value.x, 0, 100, 50),
      y: within(value.y, 0, 100, 50),
      zoom: within(value.zoom, 1, MAX_ZOOM, 1),
      fit: value.fit === "whole" ? "whole" : "fill",
    };
  } catch {
    return DEFAULT_FRAME;
  }
}

/** The text to save, or null when the framing was never changed. */
export function serializeFrame(frame: CoverFrame): string | null {
  const tidy: CoverFrame = { x: rounded(frame.x), y: rounded(frame.y), zoom: rounded(frame.zoom), fit: frame.fit };
  const untouched = tidy.x === 50 && tidy.y === 50 && tidy.zoom === 1 && tidy.fit === "fill";
  return untouched ? null : JSON.stringify(tidy);
}

export function zoomFrame(frame: CoverFrame, zoom: number): CoverFrame {
  return { ...frame, zoom: within(zoom, 1, MAX_ZOOM, frame.zoom) };
}

/** Moves the cover with the pointer. A side that already fits the frame stays where it is. */
export function panFrame(frame: CoverFrame, by: { dx: number; dy: number }, box: Size, media: Size): CoverFrame {
  if (frame.fit === "whole" || !media.width || !media.height) return frame;
  const scale = Math.max(box.width / media.width, box.height / media.height);
  const move = (position: number, distance: number, shown: number, visible: number) => {
    const hidden = frame.zoom * shown - visible;
    return hidden > 0.5 ? within(position - (distance / hidden) * 100, 0, 100, position) : position;
  };
  return {
    ...frame,
    x: move(frame.x, by.dx, media.width * scale, box.width),
    y: move(frame.y, by.dy, media.height * scale, box.height),
  };
}

/** The same framing works in a frame of any size with the same shape. */
export function frameStyle(frame: CoverFrame) {
  if (frame.fit === "whole") {
    return { objectFit: "contain" as const, objectPosition: "50% 50%", transform: "none", transformOrigin: "50% 50%" };
  }
  const point = `${frame.x}% ${frame.y}%`;
  return { objectFit: "cover" as const, objectPosition: point, transform: `scale(${frame.zoom})`, transformOrigin: point };
}

export type ClipboardCover<F> = { kind: "file"; file: F } | { kind: "address"; address: string } | { kind: "unsupported"; name: string };

const kindOfFile = (file: { name: string; type: string }) => {
  const [group, type = ""] = file.type.toLowerCase().split("/");
  return coverKind(group === "image" || group === "video" ? `x.${type}` : file.name);
};
const moves = (file: { name: string; type: string }) =>
  kindOfFile(file) === "video" || file.type === "image/gif" || extension(file.name) === "gif";
const isAddress = (text: string) => /^https:\/\/\S+$/.test(text) && coverKind(text) !== null;

/** What a paste should become. Moving covers win, so a GIF or clip does not arrive as a still. */
export function clipboardCover<F extends { name: string; type: string }>(
  { files, html, text = "" }: { files: readonly F[]; html: string; text?: string },
): ClipboardCover<F> | null {
  const moving = files.find((file) => moves(file) && kindOfFile(file));
  if (moving) return { kind: "file", file: moving };
  // Browsers copy only a still of a web GIF, but say where the real one is.
  const linked = /<img\b[^>]*?\ssrc="([^"]+)"/i.exec(html)?.[1].replace(/&amp;/g, "&");
  if (linked && isAddress(linked) && ["gif", "webp"].includes(extension(linked))) return { kind: "address", address: linked };
  const picture = files.find((file) => kindOfFile(file));
  if (picture) return { kind: "file", file: picture };
  if (files.length) return { kind: "unsupported", name: files[0].name };
  return isAddress(text.trim()) ? { kind: "address", address: text.trim() } : null;
}
