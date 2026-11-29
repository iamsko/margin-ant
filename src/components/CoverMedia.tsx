import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { coverKind, coverMoves, frameStyle, type CoverFrame, type Size } from "../lib/coverFrame";
import { mediaSrc } from "../lib/mediaSrc";
import "../styles/cover-media.css";

/**
 * Clips are read whole and played from memory. Linux cannot stream video from the app's own
 * addresses, and this way both systems behave the same.
 */
function useClip(url: string, failed: () => void) {
  const [clip, setClip] = useState("");
  const onFail = useRef(failed);
  onFail.current = failed;
  useEffect(() => {
    let gone = false;
    let made = "";
    setClip("");
    fetch(mediaSrc(url))
      .then((reply) => (reply.ok ? reply.blob() : Promise.reject(new Error(String(reply.status)))))
      .then((blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setClip(made);
      })
      .catch(() => { if (!gone) onFail.current(); });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  return clip;
}

interface Props {
  url: string;
  frame: CoverFrame;
  /** Moving covers play when true. A still cover ignores it. */
  playing: boolean;
  onSize?: (size: Size) => void;
  onFail?: () => void;
}

/** A space's cover inside its frame: a picture, a moving GIF or a silent looping clip. */
export function CoverMedia(props: Props) {
  // A new file starts again, including after one that could not be shown.
  return <Shown key={props.url} {...props} />;
}

function Shown({ url, frame, playing, onSize, onFail }: Props) {
  const [broken, setBroken] = useState(false);
  const fail = () => { setBroken(true); onFail?.(); };
  if (broken) {
    return <span className="cover-media is-broken"><ImageOff aria-hidden="true" /></span>;
  }
  return (
    <span className="cover-media">
      {coverKind(url) === "video"
        ? <Clip url={url} frame={frame} playing={playing} onSize={onSize} onFail={fail} />
        : <Picture url={url} frame={frame} playing={playing} onSize={onSize} onFail={fail} />}
    </span>
  );
}

function Clip({ url, frame, playing, onSize, onFail }: Props & { onFail: () => void }) {
  const clip = useClip(url, onFail);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element || !clip) return;
    if (playing) void element.play().catch(() => {});
    else element.pause();
  }, [playing, clip]);
  if (!clip) return null;
  return (
    <video
      ref={video}
      src={clip}
      style={frameStyle(frame)}
      muted
      loop
      playsInline
      autoPlay={playing}
      preload="auto"
      disablePictureInPicture
      onLoadedMetadata={(event) => onSize?.({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight })}
      onError={onFail}
    />
  );
}

function Picture({ url, frame, playing, onSize, onFail }: Props & { onFail: () => void }) {
  // A GIF cannot be paused, so a still copy of its first picture stands in for it.
  const mayMove = coverMoves(url);
  const still = useRef<HTMLCanvasElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);
  const frozen = mayMove && !playing;
  useEffect(() => {
    const canvas = still.current;
    const image = picture.current;
    if (!frozen || !ready || !canvas || !image) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
  }, [frozen, ready]);
  return (
    <>
      <img
        ref={picture}
        src={mediaSrc(url)}
        alt=""
        draggable={false}
        style={{ ...frameStyle(frame), visibility: frozen && ready ? "hidden" : undefined }}
        onLoad={(event) => { setReady(true); onSize?.({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); }}
        onError={onFail}
      />
      {frozen && ready ? <canvas ref={still} style={frameStyle(frame)} aria-hidden="true" /> : null}
    </>
  );
}
