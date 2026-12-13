import { useId, type CSSProperties, type ReactNode } from "react";
import { coverKind, parseFrame } from "../lib/coverFrame";
import { DEFAULT_LOOK, TAB_COLORS, type FolderLook } from "../lib/folderLook";
import type { Space } from "../types";
import { CoverMedia } from "./CoverMedia";

export type SpacePage = { title: string; excerpt: string } | null;

/** The cover, or else a glimpse of the newest page. */
function Face({ space, playing, page }: { space: Space; playing: boolean; page: SpacePage }) {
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

// The back and its tab, drawn on a 120 × 100 sheet; the art box keeps that shape, so nothing stretches.
const BACK = "M0 7Q0 0 7 0H37C43.5 0 45 8 52.5 8H113Q120 8 120 15V93Q120 100 113 100H7Q0 100 0 93Z";

function FolderBack({ look, picture }: { look: FolderLook; picture: string | null }) {
  const id = useId().replace(/:/g, "");
  const match = look.tab === "match";
  return (
    <svg className="folder-back" viewBox="0 0 120 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={`fb-${id}`}><path d={BACK} /></clipPath>
        <linearGradient id={`fl-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="0.25" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.14" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#fb-${id})`}>
        <rect className="folder-back-fill" width="120" height="100" />
        {match && picture && (
          // The same picture, much softer and a little darker, as if the back were dyed to match the front.
          <image className="folder-back-pic" href={picture} x="-12" y="-12" width="144" height="124" preserveAspectRatio="xMidYMid slice" />
        )}
        <rect width="120" height="100" fill={`url(#fl-${id})`} />
      </g>
      <path className="folder-back-edge" d={BACK} fill="none" />
    </svg>
  );
}

/** What fills a space's square: a folder with its cover on the front, or the cover alone. */
export function SpaceArt({ space, playing, page = null, look = DEFAULT_LOOK }: { space: Space; playing: boolean; page?: SpacePage; look?: FolderLook }) {
  if (look.shape === "square") return <Face space={space} playing={playing} page={page} />;
  const picture = space.cover_url && coverKind(space.cover_url) === "image" ? space.cover_url : null;
  const style = (look.tab !== "match" ? { "--tab": TAB_COLORS[look.tab] } : undefined) as CSSProperties | undefined;
  let label: ReactNode = null;
  if (look.label) label = <span className="folder-label" dir="auto">{space.name}</span>;
  return (
    <span
      className="folder"
      style={style}
      data-tab={look.tab}
      data-cover={space.cover_url ? (picture ? "picture" : "clip") : undefined}
    >
      <FolderBack look={look} picture={picture} />
      {look.paper && <span className="folder-paper" />}
      <span className="folder-front">
        <Face space={space} playing={playing} page={page} />
        {label}
      </span>
    </span>
  );
}
