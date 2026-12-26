// What to do with a heard sentence: write it, or follow it if it is one of the few spoken commands.

export type Spoken =
  | { do: "write"; text: string }
  | { do: "line" | "paragraph" | "undo" | "stop" }
  | { do: "nothing" };

/** Things the listener writes when it hears breathing, a fan or silence. */
const GHOSTS = /^(you|thank you|thanks for watching|thank you for watching|bye|\.+|\[[^\]]*\]|\([^)]*\)|♪.*)[.!]?$/i;

export function readSpoken(raw: string, seconds = 5): Spoken {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || !/[\p{L}\p{N}]/u.test(text)) return { do: "nothing" };
  if (/^[[(♪]/.test(text) && GHOSTS.test(text)) return { do: "nothing" };
  // The same words said on purpose take about as long as they should; as a ghost they come from a scrap of noise.
  if (GHOSTS.test(text) && seconds < 0.9) return { do: "nothing" };
  const plain = text.toLowerCase().replace(/[.,!?]/g, "").trim();
  if (plain === "new line" || plain === "next line") return { do: "line" };
  if (plain === "new paragraph") return { do: "paragraph" };
  if (plain === "scratch that" || plain === "undo that") return { do: "undo" };
  if (plain === "stop listening") return { do: "stop" };
  return { do: "write", text };
}

/** The words with the spaces they need between what is already there, before and after. */
export function joinSpoken(before: string, text: string, after = ""): string {
  const front = !before || /[\s([{"“‘/-]$/.test(before) ? "" : " ";
  return front + text + (/^[\p{L}\p{N}]/u.test(after) ? " " : "");
}
