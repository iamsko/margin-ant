import { parseFrame } from "../lib/coverFrame";
import { spaceInitial, spaceTone } from "../lib/spaceTile";
import type { Space } from "../types";
import { CoverMedia } from "./CoverMedia";

/** What fills a space's square: its cover, or its first letter on a colour. */
export function SpaceArt({ space, playing }: { space: Space; playing: boolean }) {
  return space.cover_url ? (
    <span className="library-cover-frame" data-testid={`space-card-cover-${space.id}`}>
      <CoverMedia url={space.cover_url} frame={parseFrame(space.cover_frame)} playing={playing} />
    </span>
  ) : (
    <span className="space-tile-initial" data-tone={spaceTone(space.id)} dir="auto">
      {spaceInitial(space.name)}
    </span>
  );
}
