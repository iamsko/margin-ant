// The Linux app's web view (WebKitGTK) gives a paste event nothing at all when the clipboard
// holds a picture: no files, no types. Every place that accepts a pasted picture then stays
// silent. The clipboard can still be read during the paste, so the picture is read here and
// the paste is sent again with it, for the page to handle as it does on Windows.

export interface ClipboardPicture { types: readonly string[]; getType(type: string): Promise<Blob> }
type ReadClipboard = () => Promise<readonly ClipboardPicture[]>;

interface Paste {
  isTrusted: boolean;
  clipboardData: { types: readonly string[] } | null;
  target: EventTarget | null;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}

/** WebKit on Linux, as the desktop app runs it. Browsers built on Chromium hand pictures over. */
export const hidesPictures = (userAgent: string) =>
  userAgent.includes("Linux") && userAgent.includes("AppleWebKit") && !/Chrom|Android/.test(userAgent);

export async function picturesOnClipboard(read: ReadClipboard): Promise<File[]> {
  const files: File[] = [];
  for (const item of await read()) {
    const type = item.types.find((offered) => offered.startsWith("image/"));
    if (!type) continue;
    const ending = type.slice("image/".length).split("+")[0];
    files.push(new File([await item.getType(type)], `image.${ending}`, { type }));
  }
  return files;
}

/** Takes over a paste that arrived empty. Returns null for every other paste. */
export function recoverPicturePaste(
  event: Paste,
  read: ReadClipboard,
  send: (target: EventTarget, files: File[]) => void,
): Promise<void> | null {
  const { target } = event;
  // A paste made by a script, including the one sent from here, is never taken over.
  if (!event.isTrusted || !event.clipboardData || event.clipboardData.types.length || !target) return null;
  // Held back now: the page's own handling would find nothing, or insert a temporary picture.
  event.preventDefault();
  event.stopImmediatePropagation();
  return picturesOnClipboard(read).then(
    (files) => { if (files.length) send(target, files); },
    () => { /* nothing readable was copied */ },
  );
}

/** Call once at start. Does nothing outside the Linux app. */
export function bridgeClipboardPictures(userAgent = navigator.userAgent) {
  if (!hidesPictures(userAgent) || !navigator.clipboard?.read) return;
  window.addEventListener("paste", (event) => {
    void recoverPicturePaste(event, () => navigator.clipboard.read(), (target, files) => {
      if (target instanceof Node && !target.isConnected) return;
      const data = new DataTransfer();
      for (const file of files) data.items.add(file);
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
    });
  }, true);
}
