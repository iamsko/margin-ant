import { coverKind, parseFrame } from "../lib/coverFrame";
import type { Space } from "../types";
import { CoverMedia } from "./CoverMedia";

const CELLS = 4;

/** One member of a group: its cover if it has one, else its name on a plain card. */
function Cell({ space }: { space: Space }) {
  const still = space.cover_url && coverKind(space.cover_url) === "image";
  return (
    <span className="group-cell" title={space.name} data-plain={!still || undefined}>
      {still
        ? <CoverMedia url={space.cover_url!} frame={parseFrame(space.cover_frame)} playing={false} />
        : <span dir="auto">{space.name}</span>}
    </span>
  );
}

/** A group's square: up to four of its spaces side by side, and how many more there are. */
export function GroupMosaic({ spaces }: { spaces: Space[] }) {
  const more = spaces.length - CELLS;
  const shown = spaces.slice(0, more > 0 ? CELLS - 1 : CELLS);
  return (
    <span className="group-mosaic" data-count={Math.min(spaces.length, CELLS)} aria-hidden="true">
      {shown.map((space) => <Cell key={space.id} space={space} />)}
      {more > 0 && <span className="group-cell group-more" data-plain>+{more + 1}</span>}
    </span>
  );
}
