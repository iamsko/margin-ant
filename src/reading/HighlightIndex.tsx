import { SavedMarkIndex, type MarkIndexProps } from "./BookmarkIndex";

export function HighlightIndex(props: MarkIndexProps) {
  return <SavedMarkIndex {...props} kind="highlight" />;
}
