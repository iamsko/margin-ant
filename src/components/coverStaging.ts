// Copying a pasted cover into the app, shared by the space box and the squares.
import { stageCoverAddress, stageCoverData } from "../lib/api";
import type { ClipboardCover } from "../lib/coverFrame";
import type { ImportedMedia } from "../types";
import { fileToBase64 } from "./timeUtils";

const MAX_BYTES = 100 * 1024 * 1024;

export const reason = (error: unknown) =>
  typeof error === "string" ? error : error instanceof Error ? error.message : "That did not work. Please try again.";

/** Stores what was pasted. Fails with a message that says why. */
export async function stagePasted(found: ClipboardCover<File>): Promise<ImportedMedia> {
  if (found.kind === "unsupported") throw `“${found.name}” cannot be a cover. Use a picture, a GIF, or an MP4 or WebM clip.`;
  if (found.kind === "address") return stageCoverAddress(found.address);
  const file = found.file;
  if (file.size > MAX_BYTES) throw "That file is larger than 100 MB. Choose a shorter clip or a smaller picture.";
  // A screenshot arrives without a useful name, so take the ending from its type.
  const fileName = /\.[a-z0-9]+$/i.test(file.name) ? file.name : `pasted.${file.type.split("/")[1]}`;
  return stageCoverData(fileName, await fileToBase64(file));
}
