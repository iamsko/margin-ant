// What a space's square shows when it has no cover.

/** How many background colours the stylesheet offers. */
export const SPACE_TONES = 5;

/** The first letter as a reader sees it, which may be several code points, such as an emoji. */
export function spaceInitial(name: string): string {
  const [first] = new Intl.Segmenter().segment(name.trim());
  return first?.segment.toLocaleUpperCase() ?? "";
}

/** A colour that stays with the space, taken from its identifier so renaming keeps it. */
export function spaceTone(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) % SPACE_TONES;
}
