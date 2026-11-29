/**
 * The note a [[link]] points to. Links written in the app carry the note's identifier.
 * Links pasted or typed as Markdown may carry only a name, with Obsidian's "#heading" after it.
 */
export function resolveLinkedNote<T extends { id: string; title: string }>(notes: readonly T[], noteId: string, title: string): T | null {
  const name = title.split("#")[0].trim().toLowerCase();
  return (
    notes.find((note) => note.id === noteId) ??
    notes.find((note) => note.title.trim().toLowerCase() === name) ??
    null
  );
}
