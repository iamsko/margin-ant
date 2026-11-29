import { mediaSrc } from "../lib/mediaSrc";
import { useEffect, useRef, useState, type RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ImagePlus } from "lucide-react";
import { importImageFromBytes, importImageFromPath } from "../lib/api";
import { fileToBase64 } from "../components/timeUtils";

type Point = {x:number; y:number};
export type CanvasImage = {src:string; text:string; width:number; height:number};
const imageExtension = /\.(?:avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp)$/i;
const imageFile = (file:File) => file.type.startsWith("image/") || imageExtension.test(file.name);

async function loadImage(source: File | string): Promise<CanvasImage> {
  const text = typeof source === "string" ? source.split(/[\\/]/).pop() || "Image" : source.name || "Pasted image";
  let src:string;
  if (typeof source === "string") {
    src = (await importImageFromPath(source)).media_url;
  } else {
    const bytes = await fileToBase64(source);
    src = isTauri()
      ? (await importImageFromBytes(text, bytes)).media_url
      : `data:${source.type || "image/png"};base64,${bytes}`;
  }
  const img = new Image();
  img.src = mediaSrc(src);
  await img.decode();
  const scale = Math.min(1, 360/img.naturalWidth, 280/img.naturalHeight);
  return {src,text,width:Math.max(1,Math.round(img.naturalWidth*scale)),height:Math.max(1,Math.round(img.naturalHeight*scale))};
}

export function GraphImageButton({onChoose}:{onChoose:(files:File[])=>void}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <button type="button" className="gc-tool" aria-label="Insert image" title="Insert image · or paste with Ctrl+V" onClick={()=>input.current?.click()}><ImagePlus size={18}/><span className="gc-tool-label">Image</span></button>
    <input hidden ref={input} type="file" multiple accept="image/*" onChange={e=>{
      onChoose(Array.from(e.target.files ?? []));
      e.target.value="";
    }}/>
  </>;
}

export function useGraphImages(
  stage:RefObject<HTMLDivElement|null>,
  toWorld:(point:Point)=>Point,
  onImages:(images:CanvasImage[],at:Point)=>void,
) {
  const callbacks=useRef({toWorld,onImages});
  callbacks.current={toWorld,onImages};
  const [message,setMessage]=useState("");
  const [over,setOver]=useState(false);
  const pending=useRef(0);
  const active=()=>stage.current?.isConnected && !stage.current.closest('[inert],[aria-hidden="true"]') && !!stage.current.getClientRects().length;
  async function insert(sources:(File|string)[], at?:Point) {
    const el=stage.current;
    if (!el || !active() || !sources.length) return;
    const rect=el.getBoundingClientRect();
    const point=callbacks.current.toWorld(at ?? {x:rect.left+rect.width/2,y:rect.top+rect.height/2});
    const ticket=++pending.current;
    setMessage("Adding images…");
    const images:CanvasImage[]=[];
    const failed:string[]=[];
    for (const source of sources) {
      try { images.push(await loadImage(source)); }
      catch { failed.push(typeof source === "string" ? source.split(/[\\/]/).pop() || "Image" : source.name || "Image"); }
    }
    if (stage.current!==el || !active()) return;
    if (images.length) callbacks.current.onImages(images,point);
    if (ticket===pending.current) setMessage(failed.length ? `Couldn’t open ${failed.join(", ")}. Try a PNG, JPEG, WebP or another browser-readable image.` : "");
  }
  useEffect(()=>{
    const el=stage.current;
    if (!el) return;
    let disposed=false, detach:(()=>void)|undefined;
    const native=isTauri();
    function paste(e:ClipboardEvent) {
      if (!active() || e.defaultPrevented) return;
      const target=e.target as Element;
      if (!el!.contains(target) && target.closest?.('input,textarea,[contenteditable="true"],[role="dialog"]')) return;
      const transfer=e.clipboardData;
      if (!transfer) return;
      const files=Array.from(transfer.files).filter(imageFile);
      if (!files.length) {
        for (const item of Array.from(transfer.items)) {
          const file=item.kind==="file" && item.getAsFile();
          if (file && imageFile(file)) files.push(file);
        }
      }
      if (files.length) { e.preventDefault(); void insert(files); }
    }
    function dragOver(e:DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();e.dataTransfer.dropEffect="copy";setOver(true);
    }
    function dragLeave(e:DragEvent) {
      if (!el!.contains(e.relatedTarget as Node|null)) setOver(false);
    }
    function drop(e:DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();e.stopPropagation();setOver(false);
      const files=Array.from(e.dataTransfer.files).filter(imageFile);
      if (files.length) void insert(files,{x:e.clientX,y:e.clientY});
      else setMessage("Choose an image file to add to your graph.");
    }
    document.addEventListener("paste",paste);
    if (native) {
      void getCurrentWebview().onDragDropEvent(({payload})=>{
        if (disposed || !active()) return;
        if (payload.type==="leave") { setOver(false);return; }
        const point={x:payload.position.x/window.devicePixelRatio,y:payload.position.y/window.devicePixelRatio};
        const inside=el.contains(document.elementFromPoint(point.x,point.y));
        setOver(inside && payload.type!=="drop");
        if (inside && payload.type==="drop") {
          const paths=payload.paths.filter(path=>imageExtension.test(path));
          if (paths.length) void insert(paths,point);
          else setMessage("Choose an image file to add to your graph.");
        }
      }).then(fn=>{ if(disposed)fn();else detach=fn; }).catch(()=>{});
    }
    el.addEventListener("dragover",dragOver);
    el.addEventListener("dragleave",dragLeave);
    el.addEventListener("drop",drop);
    return ()=>{
      disposed=true;detach?.();
      document.removeEventListener("paste",paste);
      el.removeEventListener("dragover",dragOver);
      el.removeEventListener("dragleave",dragLeave);
      el.removeEventListener("drop",drop);
    };
  },[stage]);
  return {insert,message,over};
}
