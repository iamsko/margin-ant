import { convertFileSrc, isTauri } from "@tauri-apps/api/core";

/**
 * Notes, covers and sketches store each picture under one portable address
 * (the Windows form). Linux and macOS load app pictures through a different
 * form, so convert when showing a picture, and never when saving it.
 */
const STORED = /^(?:http:\/\/folio-media\.localhost|folio-media:\/\/localhost)\//i;
const IN_IMG_TAG = /(<img\b[^>]*?\ssrc=")((?:http:\/\/folio-media\.localhost|folio-media:\/\/localhost)\/[^"]*)(")/gi;

export type MediaConverter = (file: string, protocol: string) => string;

const forThisSystem: MediaConverter = (file, protocol) =>
  isTauri() ? convertFileSrc(file, protocol) : `http://${protocol}.localhost/${file}`;

export function mediaSrc(src: string, convert: MediaConverter = forThisSystem): string {
  const stored = STORED.exec(src);
  return stored ? convert(src.slice(stored[0].length), "folio-media") : src;
}

/** The same conversion for pictures inside ready-made HTML. */
export function mediaHtml(html: string, convert: MediaConverter = forThisSystem): string {
  return html.replace(IN_IMG_TAG, (_, before: string, src: string, after: string) => before + mediaSrc(src, convert) + after);
}
