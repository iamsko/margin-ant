import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronsDownUp, Crop, Image as ImageIcon, Maximize, Minus, Plus, X } from "lucide-react";
import type { ReflowDocument } from "./reflow";
import { resolveFoldout } from "./foldoutSources";
import "./foldout.css";

export { prepareFoldoutFigures } from "./foldoutSources";
type PdfImage = { image: string; width: number; height: number };
type Options = { reflow: ReflowDocument | null; section: number; title: string; pdf?: PdfImage | null; onError: (message: string) => void };
type Reference = { id: number; src: string; caption: string; source: string; width?: number; height?: number };

export function useFoldout({ reflow, section, title, pdf, onError }: Options) {
  const [reference, setReference] = useState<Reference | null>(null);
  const owned = useRef<string | null>(null);
  const request = useRef(0);
  const origin = useRef<HTMLElement | null>(null);
  const release = () => {
    if (owned.current) URL.revokeObjectURL(owned.current);
    owned.current = null;
  };
  useEffect(() => () => { request.current++; release(); }, []);

  async function openTarget(node: Element) {
    if (!node.closest("img[data-foldout-figure],a[data-book-path]")) return false;
    const attempt = ++request.current;
    try {
      const result = await resolveFoldout(node, reflow, section);
      if (attempt !== request.current) return true;
      if (!result) return false;
      release();
      const url = URL.createObjectURL(result.blob);
      owned.current = url;
      origin.current = node.closest<HTMLElement>("a,img");
      setReference({ id: attempt, src: url, caption: result.caption, source: result.source ?? title });
      return true;
    } catch (error) {
      if (attempt === request.current) onError(error instanceof Error ? error.message : "The illustration could not be opened.");
      return true;
    }
  }
  function pinPage() {
    if (!pdf) return;
    request.current++; release();
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReference({ id: request.current, src: pdf.image, caption: "Page " + (section + 1), source: "", width: pdf.width, height: pdf.height });
  }
  function close() {
    request.current++; release(); setReference(null);
    if (origin.current?.isConnected) origin.current.focus({preventScroll:true});
    else document.querySelector<HTMLElement>(".reader-scroll")?.focus({preventScroll:true});
  }
  return { reference, openTarget, pinPage, close };
}

type Rect = { x: number; y: number; w: number; h: number };
const full: Rect = { x: 0, y: 0, w: 1, h: 1 };
const middle: Rect = { x: .25, y: .25, w: .5, h: .5 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function FoldoutPanel({foldout}: {foldout: ReturnType<typeof useFoldout>}) {
  return foldout.reference ? <FoldoutView key={foldout.reference.id} reference={foldout.reference} close={foldout.close}/> : null;
}

function FoldoutView({reference, close}: {reference: Reference; close: () => void}) {
  const [zoom, setZoom] = useState(1);
  const [collapsed, setCollapsed] = useState(false);
  const [region, setRegion] = useState<Rect>(full);
  const [selection, setSelection] = useState<Rect | null>(null);
  const [size, setSize] = useState({w:reference.width || 1,h:reference.height || 1});
  const [bounds, setBounds] = useState({w:1,h:1});
  const [failed, setFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id:number; x:number; y:number; left:number; top:number } | null>(null);
  const navigating = useRef<{x:number;y:number} | null>(null);
  const cropped = region.w < 1 || region.h < 1;
  const visible = selection ? full : region;
  const aspect = (size.w * visible.w) / (size.h * visible.h);
  const width = Math.max(1, Math.min(bounds.w, bounds.h * aspect)) * zoom;

  useEffect(() => { toggle.current?.focus({preventScroll:true}); }, []);
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node || collapsed) return;
    const resize = () => setBounds({ w: Math.max(1,node.clientWidth-16), h: Math.max(1,node.clientHeight-16) });
    resize();
    const observer = new ResizeObserver(resize); observer.observe(node);
    return () => observer.disconnect();
  }, [collapsed, !!selection]);
  useLayoutEffect(() => {
    const center = navigating.current, node = stage.current;
    if (center && node) {
      node.scrollLeft = center.x * node.scrollWidth - node.clientWidth / 2;
      node.scrollTop = center.y * node.scrollHeight - node.clientHeight / 2;
    }
    navigating.current = null;
  }, [zoom]);
  function changeZoom(next: number) {
    const node = stage.current;
    if (node) navigating.current = {x:(node.scrollLeft+node.clientWidth/2)/node.scrollWidth, y:(node.scrollTop+node.clientHeight/2)/node.scrollHeight};
    setZoom(next);
  }
  function apply(rect: Rect) {
    setRegion(rect); setSelection(null); setZoom(1);
    stage.current?.focus({preventScroll:true});
  }
  const point = (x: number, y: number) => {
    const r = sheet.current!.getBoundingClientRect();
    return {x:clamp((x-r.left)/r.width,0,1),y:clamp((y-r.top)/r.height,0,1)};
  };
  function dragRect(x: number, y: number) {
    const initial = drag.current!;
    const a = point(initial.x,initial.y), b = point(x,y);
    return {x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w:Math.abs(a.x-b.x), h:Math.abs(a.y-b.y)};
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || (!selection && zoom === 1)) return;
    e.preventDefault();
    drag.current = {id:e.pointerId,x:e.clientX,y:e.clientY,left:stage.current!.scrollLeft,top:stage.current!.scrollTop};
    e.currentTarget.setPointerCapture(e.pointerId);
    if (selection) setSelection(dragRect(e.clientX,e.clientY));
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const last = drag.current;
    if (!last || last.id !== e.pointerId) return;
    if (selection) setSelection(dragRect(e.clientX,e.clientY));
    else {
      stage.current!.scrollLeft = last.left + last.x - e.clientX;
      stage.current!.scrollTop = last.top + last.y - e.clientY;
    }
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== e.pointerId) return;
    if (selection) {
      const rect = dragRect(e.clientX,e.clientY);
      if (rect.w >= .015 && rect.h >= .015) apply(rect);
      else setSelection(middle);
    }
    drag.current = null;
  }
  function key(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (selection) setSelection(null); else close();
      return;
    }
    if (!selection || e.target !== stage.current) return;
    if (e.key === "Enter") { e.preventDefault(); apply(selection); return; }
    const delta = { ArrowLeft:[-.025,0], ArrowRight:[.025,0], ArrowUp:[0,-.025], ArrowDown:[0,.025] }[e.key];
    if (!delta) return;
    e.preventDefault(); e.stopPropagation();
    const {x,y,w,h} = selection;
    setSelection(e.shiftKey ? {x,y,w:clamp(w+delta[0],.025,1-x),h:clamp(h+delta[1],.025,1-y)}
      : {x:clamp(x+delta[0],0,1-w),y:clamp(y+delta[1],0,1-h),w,h});
  }
  function crop() {
    if (selection) { setSelection(null); return; }
    setZoom(1);setSelection(cropped ? region : middle);
    stage.current?.focus({preventScroll:true});
  }
  return <aside className={"reader-foldout"+(collapsed ? " is-collapsed" : "")} aria-label="Pinned foldout" data-testid="reader-foldout" onKeyDown={key}>
    <header className="foldout-heading">
      <button type="button" ref={toggle} className="foldout-toggle" aria-expanded={!collapsed} aria-controls="foldout-body"
        title={collapsed?"Expand foldout":"Collapse foldout"} onClick={()=>setCollapsed(!collapsed)} data-testid="foldout-toggle">
        {collapsed?<ImageIcon size={15}/>:<ChevronsDownUp size={15}/>}<span>{collapsed?reference.caption:"Foldout"}</span>
      </button>
      <button type="button" aria-label="Close foldout" title="Close foldout" onClick={close} data-testid="foldout-close"><X size={16}/></button>
    </header>
    <div className="foldout-body" id="foldout-body" hidden={collapsed}>
      <div className="foldout-caption"><strong dir="auto">{reference.caption}</strong>
        {reference.source && reference.source !== reference.caption && <span dir="auto">{reference.source}</span>}</div>
      <div ref={stage} className="foldout-stage" role="region" aria-label="Foldout image" tabIndex={0} data-testid="foldout-stage">
        {failed ? <p role="status">This image could not be displayed.</p> :
          <div className="foldout-mat"><div ref={sheet} className={"foldout-sheet"+(selection?" is-selecting":zoom>1?" is-zoomed":"")}
            style={{width,height:width/aspect}} onPointerDown={begin} onPointerMove={move} onPointerUp={finish}
            onPointerCancel={()=>{drag.current=null;if(selection)setSelection(middle);}} onLostPointerCapture={()=>{drag.current=null;}}>
            <img src={reference.src} draggable={false} alt={reference.caption} data-testid="foldout-image"
              style={{width:(100/visible.w)+"%",height:(100/visible.h)+"%",left:(-100*visible.x/visible.w)+"%",top:(-100*visible.y/visible.h)+"%"}}
              onLoad={e=>setSize({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})} onError={()=>setFailed(true)}/>
            {selection && <div className="foldout-selection" style={{left:selection.x*100+"%",top:selection.y*100+"%",width:selection.w*100+"%",height:selection.h*100+"%"}}/>}
          </div></div>}
      </div>
      {selection && <div className="foldout-instructions">Drag to select a region. Arrow keys move the selection. Shift and arrows resize it.
        <button type="button" onClick={()=>apply(selection)} disabled={selection.w<.015||selection.h<.015}>Apply region</button></div>}
      <div className="foldout-tools">
        <button type="button" aria-label="Zoom out foldout" title="Zoom out" disabled={zoom<=1||!!selection||failed} onClick={()=>changeZoom(Math.max(1,zoom-.5))}><Minus size={15}/></button>
        <output aria-label="Foldout zoom">{Math.round(zoom*100)}%</output>
        <button type="button" aria-label="Zoom in foldout" title="Zoom in" disabled={zoom>=5||!!selection||failed} onClick={()=>changeZoom(Math.min(5,zoom+.5))}><Plus size={15}/></button>
        <button type="button" className="foldout-region" aria-pressed={!!selection} disabled={failed} onClick={crop} title="Select a region" aria-label="Select foldout region"><Crop size={15}/><span>Region</span></button>
        {cropped && <button type="button" aria-label="Restore full image" title="Restore full image" onClick={()=>apply(full)}><Maximize size={15}/></button>}
      </div>
    </div>
  </aside>;
}
