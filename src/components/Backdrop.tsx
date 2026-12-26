// The picture or video behind the whole app for the "Your picture" theme, and the panel that adjusts it.
// lib/backdropPaint.ts does the painting. This file feeds it: a still once, a video or GIF frame by frame,
// and nothing at all while nobody can see the app.
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { currentBackdrop, NEW_LOOK, type Backdrop as Item, type Look } from "../lib/backdrop";
import { BackdropPainter, canPaint } from "../lib/backdropPaint";
import { backdropFile, useBackdrops, useBench } from "../lib/backdropStore";

const Customizer = lazy(() => import("./BackdropCustomizer"));

const watchTheme = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => seen.disconnect();
};
const useIsPicture = () => useSyncExternalStore(watchTheme, () => document.documentElement.dataset.theme === "picture");

export function Backdrop() {
  const on = useIsPicture();
  const shelf = useBackdrops();
  const { open, placing, compare } = useBench();
  const item = currentBackdrop(shelf);
  const shown = on && item !== undefined;
  const awake = useAwake(shelf.rest) && shelf.playing;
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-backdrop", shown);
    root.toggleAttribute("data-bare", shown && (placing || compare));
    return () => { root.removeAttribute("data-backdrop"); root.removeAttribute("data-bare"); };
  }, [shown, placing, compare]);
  if (!shown) return null;
  // "Compare" shows the file as it is, in the same place.
  const plain: Look = { ...NEW_LOOK, dim: 0, sharp: 0 };
  const { fit, flip, x, y, zoom, tone } = item.look;
  const worn = compare ? { ...item, look: { ...plain, fit, flip, x, y, zoom, tone } } : item;
  return <>
    {createPortal(<div className="backdrop" aria-hidden="true"><Layer key={item.id} item={worn} awake={awake} /></div>, document.body)}
    {open ? <Suspense fallback={null}><Customizer /></Suspense> : null}
  </>;
}

/** False while nobody can see the app and, if asked to rest, while another app is in front. */
function useAwake(rest: boolean) {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      const next = !document.hidden && (!rest || document.hasFocus());
      if (next) setAwake(true);
      // A moment's grace, so a menu or a file box does not make it stutter.
      else timer = window.setTimeout(() => setAwake(false), document.hidden ? 0 : 1200);
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
    };
  }, [rest]);
  return awake;
}

/** The window in real pixels, with a margin when the picture drifts, so its edges never show. */
function useWindowPixels(more: number) {
  const read = () => ({ width: Math.round(innerWidth * devicePixelRatio * more), height: Math.round(innerHeight * devicePixelRatio * more) });
  const [size, setSize] = useState(read);
  useEffect(() => {
    let timer = 0;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setSize(read()), 120); };
    setSize(read());
    window.addEventListener("resize", later);
    return () => { window.clearTimeout(timer); window.removeEventListener("resize", later); };
  }, [more]);
  return size;
}

const place = ({ x, y, zoom, fit, flip }: Look): CSSProperties =>
  ({ objectFit: fit === "whole" ? "contain" : "cover", objectPosition: `${x}% ${y}%`, transform: `scale(${zoom * (flip ? -1 : 1)}, ${zoom})`, transformOrigin: `${x}% ${y}%` });

/** Drift changes how far the layer grows, so the painting is made larger by the same amount and stays sharp. */
const growth = (drift: number) => 1 + (drift / 100) * 0.14;

function Layer({ item, awake }: { item: Item; awake: boolean }) {
  const [file, setFile] = useState<Blob | null>(null);
  const [ready, setReady] = useState(false);
  const [plain, setPlain] = useState(!canPaint());
  const { drift } = item.look;
  useEffect(() => {
    let gone = false;
    // If the file is gone, the small copy stays on screen.
    backdropFile(item.url).then((blob) => { if (!gone) setFile(blob); }, () => undefined);
    return () => { gone = true; };
  }, [item.url]);
  const onReady = useRef(() => setReady(true)).current;
  const style = drift ? { "--grow": growth(drift), animationDuration: `${Math.round(110 - drift * 0.7)}s`, animationPlayState: awake ? "running" : "paused" } as CSSProperties : undefined;
  return (
    <>
      {item.thumb ? <img className="backdrop-first" src={item.thumb} alt="" style={place(item.look)} /> : null}
      {file ? <div className="backdrop-media" data-ready={ready || undefined} data-drift={drift ? "" : undefined} style={style}>
        {plain ? <Plain item={item} file={file} awake={awake} onReady={onReady} /> : <Painted item={item} file={file} awake={awake} onReady={onReady} onFail={() => setPlain(true)} />}
      </div> : null}
    </>
  );
}

interface Props { item: Item; file: Blob; awake: boolean; onReady: () => void }

function useAddress(file: Blob) {
  const [address, setAddress] = useState("");
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setAddress(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return address;
}

function Painted({ item, file, awake, onReady, onFail }: Props & { onFail: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [painter, setPainter] = useState<BackdropPainter | null>(null);
  const box = useWindowPixels(growth(item.look.drift));
  useEffect(() => {
    let made: BackdropPainter | null = null;
    try {
      made = new BackdropPainter(canvas.current!, onReady);
    } catch (error) { console.error("Backdrop painter", error); }
    if (!made?.works) { onFail(); return; }
    setPainter(made);
    return () => made?.dispose();
  }, []);
  useEffect(() => { painter?.resize(box); }, [painter, box]);
  useEffect(() => { painter?.set(item); }, [painter, item]);
  useEffect(() => {
    if (painter && item.kind === "still") painter.still(file, { width: item.width, height: item.height }).catch(onFail);
  }, [painter, file]);
  return <>
    <canvas ref={canvas} />
    {painter && item.kind === "video" ? <VideoFrames painter={painter} file={file} awake={awake} speed={item.look.speed} /> : null}
    {painter && item.kind === "moving" ? <AnimatedFrames painter={painter} file={file} awake={awake} speed={item.look.speed} onFail={onFail} /> : null}
  </>;
}

function VideoFrames({ painter, file, awake, speed }: { painter: BackdropPainter; file: Blob; awake: boolean; speed: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const address = useAddress(file);
  useEffect(() => {
    const v = video.current;
    if (!v || !address) return;
    let waiting = 0, last = -Infinity;
    const show = () => { if (v.readyState >= 2) painter.frame(v, v.videoWidth, v.videoHeight); };
    const onFrame = (now: number) => {
      // Slow pictures need no more than 30 a second; 60 keeps every second one.
      if (now - last > 24) { last = now; show(); }
      waiting = v.requestVideoFrameCallback(onFrame);
    };
    waiting = v.requestVideoFrameCallback(onFrame);
    v.addEventListener("loadeddata", show);
    return () => { v.cancelVideoFrameCallback(waiting); v.removeEventListener("loadeddata", show); };
  }, [painter, address]);
  useEffect(() => {
    const v = video.current;
    if (!v || !address) return;
    v.defaultPlaybackRate = v.playbackRate = speed;
    if (awake) void v.play().catch(() => undefined);
    else v.pause();
  }, [awake, address, speed]);
  return address ? <video ref={video} src={address} className="is-source" muted loop playsInline preload="auto" disablePictureInPicture /> : null;
}

interface Decoded { image: VideoFrame }
interface FrameReader { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }; completed: Promise<void>; decode(from: { frameIndex: number }): Promise<Decoded>; close(): void }

/** GIFs and other animated pictures, read frame by frame so that every setting works on them too. */
function AnimatedFrames({ painter, file, awake, speed, onFail }: { painter: BackdropPainter; file: Blob; awake: boolean; speed: number; onFail: () => void }) {
  const run = useRef({ awake, speed, wake: () => {} });
  run.current.awake = awake;
  run.current.speed = speed;
  useEffect(() => { if (awake) run.current.wake(); }, [awake]);
  useEffect(() => {
    const Reader = (globalThis as { ImageDecoder?: new (from: { data: ReadableStream; type: string }) => FrameReader }).ImageDecoder;
    if (!Reader) { onFail(); return; }
    let over = false;
    const reader = new Reader({ data: file.stream(), type: file.type });
    void (async () => {
      await reader.completed;
      const count = reader.tracks.selectedTrack?.frameCount ?? 1;
      for (let n = 0; !over; n = (n + 1) % count) {
        const { image } = await reader.decode({ frameIndex: n });
        if (over) { image.close(); break; }
        painter.frame(image, image.displayWidth, image.displayHeight);
        const rest = Math.max(20, (image.duration ?? 100_000) / 1000) / run.current.speed;
        image.close();
        await new Promise((next) => setTimeout(next, rest));
        if (!run.current.awake) await new Promise<void>((next) => { run.current.wake = next; });
      }
    })().catch(() => { if (!over) onFail(); });
    return () => { over = true; run.current.wake(); reader.close(); };
  }, [painter, file]);
  return null;
}

/** For the rare computer whose graphics card cannot be used: the file itself, with the settings the browser can do. */
function Plain({ item, file, awake, onReady }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const address = useAddress(file);
  const { look } = item;
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    v.playbackRate = look.speed;
    if (awake) void v.play().catch(() => undefined); else v.pause();
  }, [awake, address, look.speed]);
  if (!address) return null;
  const lit = 2 ** ((look.light / 100) * 0.64) * (look.tone === "dark" ? 1 - look.dim / 100 : 1);
  const style = { ...place(look), filter: `brightness(${lit}) contrast(${1 + (look.contrast / 100) * 0.7}) saturate(${look.colour}%) blur(${look.blur}px)` };
  return item.kind === "video"
    ? <video ref={video} src={address} muted loop playsInline preload="auto" style={style} onLoadedData={onReady} />
    : <img src={address} alt="" style={style} onLoad={onReady} />;
}
