// Draw on a picture: pen, arrow, circle and text, in a few colours. Saving makes a new picture; the original stays in the media folder.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Circle, PenLine, Type, Undo2, X } from "lucide-react";
import { mediaSrc } from "../lib/mediaSrc";
import { importImageFromBytes } from "../lib/api";

type Pt = { x: number; y: number };
type Mark =
  | { kind: "pen"; color: string; w: number; pts: Pt[] }
  | { kind: "arrow"; color: string; w: number; a: Pt; b: Pt }
  | { kind: "circle"; color: string; w: number; a: Pt; b: Pt }
  | { kind: "text"; color: string; w: number; at: Pt; text: string };

const COLORS = ["#e5484d", "#2f5bea", "#f2c14e", "#111111", "#ffffff"];
const SIZES = [4, 8, 14];
const MAX_SIDE = 2200;

function draw(ctx: CanvasRenderingContext2D, m: Mark) {
  ctx.strokeStyle = ctx.fillStyle = m.color;
  ctx.lineWidth = m.w; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (m.kind === "pen") {
    ctx.beginPath();
    m.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (m.pts.length === 1) ctx.lineTo(m.pts[0].x + 0.01, m.pts[0].y);
    ctx.stroke();
  } else if (m.kind === "arrow") {
    const ang = Math.atan2(m.b.y - m.a.y, m.b.x - m.a.x), head = m.w * 4 + 10;
    ctx.beginPath(); ctx.moveTo(m.a.x, m.a.y); ctx.lineTo(m.b.x, m.b.y); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(m.b.x - head * Math.cos(ang - 0.45), m.b.y - head * Math.sin(ang - 0.45));
    ctx.lineTo(m.b.x, m.b.y);
    ctx.lineTo(m.b.x - head * Math.cos(ang + 0.45), m.b.y - head * Math.sin(ang + 0.45));
    ctx.stroke();
  } else if (m.kind === "circle") {
    ctx.beginPath();
    ctx.ellipse((m.a.x + m.b.x) / 2, (m.a.y + m.b.y) / 2, Math.abs(m.b.x - m.a.x) / 2, Math.abs(m.b.y - m.a.y) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const size = m.w * 4 + 16;
    ctx.font = `600 ${size}px system-ui, sans-serif`; ctx.textBaseline = "top";
    ctx.lineWidth = Math.max(3, size / 7); ctx.strokeStyle = m.color === "#ffffff" || m.color === "#f2c14e" ? "rgba(0,0,0,.65)" : "rgba(255,255,255,.85)";
    m.text.split("\n").forEach((line, i) => { ctx.strokeText(line, m.at.x, m.at.y + i * size * 1.2); ctx.fillText(line, m.at.x, m.at.y + i * size * 1.2); });
  }
}

export function AnnotateModal({ src, onSave, onClose }: { src: string; onSave: (mediaUrl: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<ImageBitmap | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [live, setLive] = useState<Mark | null>(null);
  const [tool, setTool] = useState<"pen" | "arrow" | "circle" | "text">("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(1);
  const [state, setState] = useState<"loading" | "ready" | "saving" | "failed">("loading");
  const [error, setError] = useState("");
  const [typing, setTyping] = useState<{ at: Pt; left: number; top: number } | null>(null);

  const paint = useCallback((extra: Mark | null) => {
    const c = canvas.current, img = image.current;
    if (!c || !img) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    [...marks, ...(extra ? [extra] : [])].forEach(m => draw(ctx, m));
  }, [marks]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(mediaSrc(src));
        if (!res.ok) throw new Error(`Could not read the picture (${res.status}).`);
        const bmp = await createImageBitmap(await res.blob());
        if (!live) return;
        image.current = bmp;
        const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
        const c = canvas.current!;
        c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        setState("ready");
      } catch (err) { if (live) { setError(err instanceof Error ? err.message : "Could not open the picture."); setState("failed"); } }
    })();
    return () => { live = false; };
  }, [src]);
  useEffect(() => { if (state === "ready") paint(live); }, [state, paint, live]);

  const point = (e: React.PointerEvent): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.current!.width, y: ((e.clientY - r.top) / r.height) * canvas.current!.height };
  };
  const scale = () => canvas.current ? canvas.current.width / 900 : 1;
  const width = () => SIZES[size] * Math.max(1, scale());

  const down = (e: React.PointerEvent) => {
    if (state !== "ready" || typing) return;
    const p = point(e);
    if (tool === "text") {
      const r = canvas.current!.getBoundingClientRect(), box = canvas.current!.parentElement!.getBoundingClientRect();
      setTyping({ at: p, left: e.clientX - box.left, top: e.clientY - box.top });
      void r;
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    setLive(tool === "pen" ? { kind: "pen", color, w: width(), pts: [p] } : tool === "arrow" ? { kind: "arrow", color, w: width(), a: p, b: p } : { kind: "circle", color, w: width(), a: p, b: p });
  };
  const move = (e: React.PointerEvent) => {
    if (!live) return;
    const p = point(e);
    setLive(live.kind === "pen" ? { ...live, pts: [...live.pts, p] } : live.kind === "text" ? live : { ...live, b: p });
  };
  const up = () => { if (live) { setMarks(m => [...m, live]); setLive(null); } };

  const commitText = (text: string) => {
    if (typing && text.trim()) setMarks(m => [...m, { kind: "text", color, w: width(), at: typing.at, text: text.trim() }]);
    setTyping(null);
  };

  const save = async () => {
    const c = canvas.current;
    if (!c) return;
    setState("saving");
    try {
      paint(null);
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, "image/png"));
      if (!blob) throw new Error("Could not make the picture.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const imported = await importImageFromBytes("annotated.png", btoa(bin));
      onSave(imported.media_url);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save the picture."); setState("failed"); }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing) return;
      if (e.key === "Escape") onClose();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); setMarks(m => m.slice(0, -1)); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [typing, onClose]);

  const toolBtn = (id: typeof tool, label: string, icon: React.ReactNode) => (
    <button type="button" aria-pressed={tool === id} title={label} aria-label={label} onClick={() => setTool(id)}>{icon}</button>
  );
  return createPortal(
    <div className="ann-backdrop" role="dialog" aria-modal="true" aria-label="Draw on the picture">
      <div className="ann-top">
        {toolBtn("pen", "Pen", <PenLine size={16} />)}
        {toolBtn("arrow", "Arrow", <ArrowUpRight size={16} />)}
        {toolBtn("circle", "Circle", <Circle size={16} />)}
        {toolBtn("text", "Text", <Type size={16} />)}
        <span style={{ width: 10 }} />
        {COLORS.map(c => <button key={c} type="button" className="ann-swatch" style={{ background: c }} aria-pressed={color === c} aria-label={`Colour ${c}`} onClick={() => setColor(c)} />)}
        <span style={{ width: 10 }} />
        {SIZES.map((s, i) => <button key={s} type="button" aria-pressed={size === i} aria-label={["Thin", "Medium", "Thick"][i]} title={["Thin", "Medium", "Thick"][i]} onClick={() => setSize(i)}>
          <i style={{ display: "block", width: 14, height: s / 2 + 1, borderRadius: 4, background: "currentColor" }} /></button>)}
        <button type="button" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!marks.length} onClick={() => setMarks(m => m.slice(0, -1))}><Undo2 size={16} /></button>
        <span className="ann-gap" />
        {state === "failed" && <span className="ann-msg">{error}</span>}
        <button type="button" onClick={onClose}><X size={16} /> Cancel</button>
        <button type="button" className="ann-save" disabled={state !== "ready"} onClick={() => void save()}>{state === "saving" ? "Saving…" : "Save"}</button>
      </div>
      <div className="ann-stage">
        <div className="ann-wrap">
          <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          {typing && (
            <textarea className="ann-text" style={{ left: typing.left, top: typing.top }} autoFocus rows={1} placeholder="Type, then Enter"
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commitText(e.currentTarget.value); } if (e.key === "Escape") setTyping(null); }}
              onBlur={e => commitText(e.currentTarget.value)} />
          )}
        </div>
        {state === "loading" && <p className="ann-msg">Opening…</p>}
      </div>
    </div>,
    document.body,
  );
}
