import { parseFrame } from "../lib/coverFrame";
import type { Space } from "../types";
import { CoverMedia } from "./CoverMedia";

export type SpacePage = { title: string; excerpt: string } | null;

/** What fills a space's square: its cover, or else a glimpse of its newest page. */
export function SpaceArt({ space, playing, page = null }: { space: Space; playing: boolean; page?: SpacePage }) {
  return space.cover_url ? (
    <span className="library-cover-frame" data-testid={`space-card-cover-${space.id}`}>
      <CoverMedia url={space.cover_url} frame={parseFrame(space.cover_frame)} playing={playing} />
    </span>
  ) : (
    <span className="space-tile-page" data-empty={!page || undefined} dir="auto">
      {page ? <>
        <b>{page.title.trim() || "Untitled"}</b>
        {page.excerpt.trim() && <span>{page.excerpt.trim()}</span>}
      </> : <span>No notes yet</span>}
    </span>
  );
}
