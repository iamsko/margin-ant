import { mediaSrc } from "../lib/mediaSrc";
import { confirmRemoval } from "../components/HoldDelete";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Grip, Trash2 } from "lucide-react";
import { importImageFromBytes, importImageFromPath } from "../lib/api";
import { fileToBase64 } from "../components/timeUtils";
import { strokePath } from "../graphs/drawing";
import type { DiaryImage, DiaryPage, DiaryStroke } from "./diaryStore";
import { pageFont } from "./diaryFonts";
import { PAGE_WIDTH as WIDTH, PAGE_HEIGHT as HEIGHT, beginSpreadInk, paperProjection, type InkParts } from "./spreadInk";
import "./diaryPaper.css";
import "./diaryFonts.css";
import "./diaryPhotoEditor.css";

const inkColors=[{name:"Blue",value:"#244a8a"},{name:"Violet",value:"#68428b"},{name:"Black",value:"#282725"}];
const imageExtension=/\.(?:avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp)$/i;
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));
type Point={x:number;y:number};
type Choice={kind:"image"|"stroke";id:string};
type Props={page:DiaryPage; date:string; pageNumber:number; folio:number; interactive:boolean; color:string; tool:"pen"|"select"|"type";penWidth:number;onToolMenu?:(x:number,y:number)=>void;onInkCommit:(parts:InkParts)=>void; pasteTarget?:boolean; onChange:(page:DiaryPage)=>void;onImportBusy?:(busy:boolean)=>void};
type Gesture={pointer:number;start:Point;clientStart:Point;moved:boolean} & (
  {kind:"pen";ink:ReturnType<typeof beginSpreadInk>} | {kind:"blank"} |
  {kind:"image"|"resize";image:DiaryImage} | {kind:"stroke";stroke:DiaryStroke}
);

function imageFrame(image:DiaryImage):CSSProperties{
  return {left:`${image.x/WIDTH*100}%`,top:`${image.y/HEIGHT*100}%`,width:`${image.width/WIDTH*100}%`,height:`${image.height/HEIGHT*100}%`};
}
function Ink({strokes,selected,onSelect}:{strokes:DiaryStroke[];selected?:string;onSelect?:(id:string)=>void}){
  return <svg className="diary-ink" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden={!onSelect}>
    {strokes.map(stroke=>{
      const d=strokePath(stroke.points);
      return <g key={stroke.id} data-diary-stroke={stroke.id} tabIndex={onSelect?0:undefined} role={onSelect?"button":undefined} aria-label={onSelect?"Ink stroke":undefined}
        onFocus={onSelect?()=>onSelect(stroke.id):undefined} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {onSelect&&<path className="diary-ink-hit" d={d} stroke="transparent" strokeWidth={Math.max(13,stroke.width+7)}/>}
        {stroke.id===selected&&<path d={d} stroke="#b58f5b" strokeOpacity=".42" strokeWidth={stroke.width+5}/>}
        <path d={d} stroke={stroke.color} strokeWidth={stroke.width}/>
      </g>;
    })}
  </svg>;
}
function StaticPaper({page,folio,pageNumber}:Pick<Props,"page"|"folio"|"pageNumber">){
  return <div className="diary-paper" data-side={pageNumber} data-typeface={page.font??"book"} style={{"--diary-typeface":pageFont(page.font).family} as CSSProperties} aria-hidden="true">
    <span className="diary-folio">{folio}</span><div className="diary-paper-lines"/>
    <div className="diary-handwriting diary-typed-entry diary-handwriting-static">{page.text}</div>
    <Ink strokes={page.strokes}/>
    {page.images.map(image=><div key={image.id} className="diary-photo" style={imageFrame(image)}><img src={mediaSrc(image.src)} alt="" draggable={false}/></div>)}
  </div>;
}

async function loadPhoto(file:File|string):Promise<DiaryImage>{
  const label=typeof file==="string" ? file.split(/[\\/]/).pop()||"Photo" : file.name||"Pasted image";
  let src:string;
  if(typeof file==="string")src=(await importImageFromPath(file)).media_url;
  else {
    const bytes=await fileToBase64(file);
    src=isTauri()?(await importImageFromBytes(label,bytes)).media_url:`data:${file.type||"image/png"};base64,${bytes}`;
  }
  const bitmap=new Image();bitmap.src=mediaSrc(src);await bitmap.decode();
  const scale=Math.min(1,240/bitmap.naturalWidth,235/bitmap.naturalHeight);
  return {id:crypto.randomUUID(),label,src,width:Math.max(1,bitmap.naturalWidth*scale),height:Math.max(1,bitmap.naturalHeight*scale),x:0,y:0};
}

const importsInFlight=new Set<Promise<void>>();
export async function waitForDiaryPhotos():Promise<void>{
  while(importsInFlight.size)await Promise.allSettled([...importsInFlight]);
}

function EditablePaper({page,date,pageNumber,folio,tool,color,penWidth,onToolMenu,onInkCommit,pasteTarget=pageNumber===0,onChange,onImportBusy}:Props){
  const sheet=useRef<HTMLDivElement>(null);
  const latest=useRef({page,pasteTarget,onChange,onImportBusy});
  latest.current={page,pasteTarget,onChange,onImportBusy};
  const gesture=useRef<Gesture|null>(null);
  const [selection,select]=useState<Choice|null>(null);
  const [inkPreview,setInkPreview]=useState<DiaryStroke[]>([]);
  const [preview,setPreview]=useState<DiaryImage|DiaryStroke|null>(null);
  const [over,setOver]=useState(false);
  const [message,setMessage]=useState("");
  function commit(next:DiaryPage){latest.current.page=next;latest.current.onChange(next);}
  function point(x:number,y:number):Point{
    return paperProjection(sheet.current!)(x,y);
  }
  useEffect(()=>{
    setPreview(null);select(null);setInkPreview([]);
    const el=sheet.current!;
    const preview=(event:Event)=>setInkPreview((event as CustomEvent<DiaryStroke[]>).detail);
    function cancel(){
      const g=gesture.current;gesture.current=null;
      if(g?.kind==="pen")g.ink.paint(true);
      if(g)setPreview(null);
      if(g&&el.hasPointerCapture(g.pointer))el.releasePointerCapture(g.pointer);
    }
    el.addEventListener("diary-ink-preview",preview);window.addEventListener("blur",cancel);
    return ()=>{el.removeEventListener("diary-ink-preview",preview);window.removeEventListener("blur",cancel);cancel();};
  },[tool]);
  useEffect(()=>{
    const el=sheet.current!;
    let disposed=false,unlisten:(()=>void)|undefined;
    let pending=0;
    const isImage=(file:File)=>file.type.startsWith("image/")||imageExtension.test(file.name);
    async function decode(files:(File|string)[],at:Point){
      const added:DiaryImage[]=[];
      const failures:string[]=[];
      for(const file of files){
        if(disposed)return;
        try{
          const img=await loadPhoto(file),offset=added.length*16;
          added.push({...img,x:clamp(at.x-img.width/2+offset,0,WIDTH-img.width),y:clamp(at.y-img.height/2+offset,0,HEIGHT-img.height)});
        }catch{failures.push(typeof file==="string"?file.split(/[\\/]/).pop()||"Photo":file.name||"Photo");}
      }
      if(disposed)return;
      const current=latest.current.page;
      if(added.length){commit({...current,images:[...current.images,...added]});select({kind:"image",id:added[added.length-1].id});}
      setMessage(failures.length?`Couldn’t open ${failures.join(", ")}.`:"");
    }
    function insert(files:(File|string)[],at:Point){
      if(!files.length||disposed)return;
      if(++pending===1)latest.current.onImportBusy?.(true);
      const job=decode(files,at).finally(()=>{
        importsInFlight.delete(job);
        if(--pending===0&&!disposed)latest.current.onImportBusy?.(false);
      });
      importsInFlight.add(job);
    }
    function picker(event:Event){
      const data=(event as CustomEvent<{date:string;pageNumber:number;files:File[]}>).detail;
      if(data?.date===date&&data.pageNumber===pageNumber)void insert(data.files.filter(isImage),{x:WIDTH/2,y:HEIGHT*.44});
    }
    function paste(e:ClipboardEvent){
      if(e.defaultPrevented||el.closest('[inert],[aria-hidden="true"]')||!el.getClientRects().length)return;
      const target=e.target instanceof Element?e.target:document.activeElement;
      const paper=target?.closest(".diary-paper[data-tool]");
      if(paper?paper!==el:!latest.current.pasteTarget||target?.closest('input,textarea,dialog,[role="dialog"],[contenteditable="true"]'))return;
      const data=e.clipboardData;
      if(!data)return;
      const files=Array.from(data.files).filter(isImage);
      if(!files.length)for(const item of Array.from(data.items)){
        const file=item.kind==="file"&&item.getAsFile();
        if(file&&isImage(file))files.push(file);
      }
      if(files.length){e.preventDefault();void insert(files,{x:WIDTH/2,y:HEIGHT*.44});}
    }
    function dragOver(e:DragEvent){if(e.dataTransfer?.types.includes("Files")){e.preventDefault();e.dataTransfer.dropEffect="copy";setOver(true);}}
    function leave(e:DragEvent){if(!el.contains(e.relatedTarget as Node|null))setOver(false);}
    function drop(e:DragEvent){
      if(!e.dataTransfer?.types.includes("Files"))return;
      e.preventDefault();e.stopPropagation();setOver(false);
      const files=Array.from(e.dataTransfer.files).filter(isImage);
      if(files.length)void insert(files,point(e.clientX,e.clientY));else setMessage("Choose an image file.");
    }
    if(isTauri())void getCurrentWebview().onDragDropEvent(({payload})=>{
      if(disposed)return;
      if(payload.type==="leave"){setOver(false);return;}
      const x=payload.position.x/devicePixelRatio,y=payload.position.y/devicePixelRatio;
      const inside=el.contains(document.elementFromPoint(x,y));setOver(inside&&payload.type!=="drop");
      if(inside&&payload.type==="drop"){
        const paths=payload.paths.filter(path=>imageExtension.test(path));
        if(paths.length)void insert(paths,point(x,y));else setMessage("Choose an image file.");
      }
    }).then(fn=>{if(disposed)fn();else unlisten=fn;}).catch(()=>{});
    window.addEventListener("diary-add-photos",picker);document.addEventListener("paste",paste);
    el.addEventListener("dragover",dragOver);el.addEventListener("dragleave",leave);el.addEventListener("drop",drop);
    return ()=>{disposed=true;if(pending)latest.current.onImportBusy?.(false);unlisten?.();window.removeEventListener("diary-add-photos",picker);document.removeEventListener("paste",paste);el.removeEventListener("dragover",dragOver);el.removeEventListener("dragleave",leave);el.removeEventListener("drop",drop);};
  },[date,pageNumber]);
  function down(e:ReactPointerEvent<HTMLDivElement>){
    if(!e.isPrimary||e.button!==0||gesture.current)return;
    const target=e.target as Element;
    if(target.closest("button,input,textarea")){if(target.closest("textarea"))select(null);return;}
    if(tool==="type"){sheet.current?.querySelector("textarea")?.focus({preventScroll:true});return;}
    const clientStart={x:e.clientX,y:e.clientY};
    const base={start:point(e.clientX,e.clientY),pointer:e.pointerId,clientStart,moved:false};
    if(tool==="pen"){
      const ink=beginSpreadInk(e.currentTarget,clientStart,color,penWidth);
      gesture.current={...base,kind:"pen",ink};select(null);
    }else{
      const image=page.images.find(item=>item.id===target.closest("[data-diary-image]")?.getAttribute("data-diary-image"));
      const stroke=page.strokes.find(item=>item.id===target.closest("[data-diary-stroke]")?.getAttribute("data-diary-stroke"));
      if(image){select({kind:"image",id:image.id});gesture.current={...base,kind:target.closest("[data-photo-resize]")?"resize":"image",image};}
      else if(stroke){select({kind:"stroke",id:stroke.id});gesture.current={...base,kind:"stroke",stroke};}
      else{select(null);gesture.current={...base,kind:"blank"};}
    }
    e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
  }
  function sample(g:Extract<Gesture,{kind:"stroke"|"image"|"resize"}>,e:ReactPointerEvent<HTMLDivElement>){
    const p=point(e.clientX,e.clientY),dx=p.x-g.start.x,dy=p.y-g.start.y;
    if(g.kind==="stroke"){
      const low={x:WIDTH,y:HEIGHT},high={x:0,y:0};
      for(const p of g.stroke.points){low.x=Math.min(low.x,p.x);low.y=Math.min(low.y,p.y);high.x=Math.max(high.x,p.x);high.y=Math.max(high.y,p.y);}
      const x=clamp(dx,-low.x,WIDTH-high.x),y=clamp(dy,-low.y,HEIGHT-high.y);
      return {...g.stroke,points:g.stroke.points.map(p=>({x:p.x+x,y:p.y+y}))};
    }
    const img=g.image;
    if(g.kind==="image")return {...img,x:clamp(img.x+dx,0,WIDTH-img.width),y:clamp(img.y+dy,0,HEIGHT-img.height)};
    const max=Math.min((WIDTH-img.x)/img.width,(HEIGHT-img.y)/img.height);
    const scale=clamp(1+(dx*img.width+dy*img.height)/(img.width**2+img.height**2),Math.min(max,24/Math.max(img.width,img.height)),max);
    return {...img,width:img.width*scale,height:img.height*scale};
  }
  function track(g:Gesture,e:ReactPointerEvent<HTMLDivElement>){
    const points=g.kind==="pen"?(e.nativeEvent.getCoalescedEvents?.()??[]):[];
    for(const event of [...points,e.nativeEvent]){
      const x=event.clientX,y=event.clientY;
      if(Math.hypot(x-g.clientStart.x,y-g.clientStart.y)>3)g.moved=true;
      if(g.kind==="pen")g.ink.append({x,y});
    }
  }
  function move(e:ReactPointerEvent<HTMLDivElement>){
    const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    track(g,e);if(!g.moved)return;
    if(g.kind==="pen")g.ink.paint();
    else if(g.kind!=="blank")setPreview(sample(g,e));
  }
  function end(e:ReactPointerEvent<HTMLDivElement>,cancel=false){
    const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    gesture.current=null;setPreview(null);
    if(!cancel)track(g,e);
    if(g.kind==="pen")g.ink.paint(true);
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    if(cancel)return;
    if(!g.moved){
      if(g.kind==="pen"||g.kind==="blank")onToolMenu?.(e.clientX,e.clientY);
      return;
    }
    if(g.kind==="pen"){
      if(g.ink.parts.some(part=>part.length))onInkCommit(g.ink.parts);
    }else if(g.kind!=="blank"){
      const updated=sample(g,e),current=latest.current.page;
      if("points" in updated)commit({...current,strokes:current.strokes.map(s=>s.id===updated.id?updated:s)});
      else commit({...current,images:current.images.map(i=>i.id===updated.id?updated:i)});
    }
  }
  async function remove(){
    if(!selection || !await confirmRemoval(selection.kind==="image"?"Delete photo?":"Delete stroke?"))return;
    const current=latest.current.page;
    commit(selection.kind==="image"?{...current,images:current.images.filter(i=>i.id!==selection.id)}:{...current,strokes:current.strokes.filter(s=>s.id!==selection.id)});
    select(null);sheet.current?.focus({preventScroll:true});
  }
  const drawing=preview&&"points" in preview?preview:null;
  const strokes=drawing?page.strokes.map(s=>s.id===drawing.id?drawing:s):[...page.strokes,...inkPreview];
  const selectedImage=selection?.kind==="image"?page.images.find(i=>i.id===selection.id):undefined;
  return <div className="diary-paper" ref={sheet} data-side={pageNumber} data-typeface={page.font??"book"} style={{"--diary-typeface":pageFont(page.font).family} as CSSProperties} data-tool={tool} data-photo-over={over} tabIndex={0} role="group" aria-label={`Diary page ${folio}`}
    onPointerDown={down} onPointerMove={move}
    onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)}
    onKeyDown={e=>{if((e.target as Element).closest("textarea,input,button"))return;if(selection&&(e.key==="Delete"||e.key==="Backspace")){e.preventDefault();remove();}if(e.key==="Escape")select(null);}}>
    {[[0,0],[100,0],[100,100],[0,100]].map(([x,y])=><i className="diary-corner-point" key={x+","+y} aria-hidden="true" style={{left:x+"%",top:y+"%"}}/>)}
    <span className="diary-folio" aria-hidden="true">{folio}</span><div className="diary-paper-lines"/>
    {tool==="type"?<textarea className="diary-handwriting diary-typed-entry" aria-label={`Entry text on page ${folio}`}
      value={page.text} onChange={e=>commit({...latest.current.page,text:e.target.value})}/>:<div className="diary-handwriting diary-typed-entry diary-handwriting-static">{page.text}</div>}
    <Ink strokes={strokes} selected={selection?.kind==="stroke"?selection.id:undefined} onSelect={tool==="select"?id=>select({kind:"stroke",id}):undefined}/>
    {page.images.map(original=>{
      const img=preview&&"src" in preview&&preview.id===original.id?preview:original;
      const selected=tool==="select"&&selection?.id===img.id;
      return <div key={img.id} data-diary-image={img.id} className="diary-photo" data-selected={selected} style={imageFrame(img)}
        role="group" tabIndex={tool==="select"?0:-1} aria-label={img.label||"Photo"} onFocus={()=>{if(tool==="select")select({kind:"image",id:img.id});}}>
        <img src={mediaSrc(img.src)} alt={img.label} draggable={false}/>
        {selected&&<span data-photo-resize="" className="diary-photo-resize" title="Drag to resize photo"><Grip size={12}/></span>}
      </div>;
    })}
    {tool==="select"&&selection&&<div className="diary-item-tools">
      {selectedImage&&<input type="text" className="diary-photo-caption" aria-label="Photo description" value={selectedImage.label}
        onChange={e=>{const value=e.target.value,current=latest.current.page;commit({...current,images:current.images.map(i=>i.id===selectedImage.id?{...i,label:value}:i)});}}/>}
      {selection.kind==="stroke"&&inkColors.map(ink=><button key={ink.name} type="button" title={ink.name+" ink"} aria-label={"Change stroke to "+ink.name} onClick={()=>{const current=latest.current.page;commit({...current,strokes:current.strokes.map(s=>s.id===selection.id?{...s,color:ink.value}:s)});}}><i style={{background:ink.value}}/></button>)}
      <button type="button" aria-label={selection.kind==="image"?"Remove photo":"Remove stroke"} onClick={remove}><Trash2 size={15}/></button>
    </div>}
    {message&&<div role="alert" className="diary-paper-message">{message}<button aria-label="Dismiss" onClick={()=>setMessage("")}>×</button></div>}
  </div>;
}

export function DiaryPaper(props:Props){
  return props.interactive?<EditablePaper key={props.date+"-"+props.pageNumber} {...props}/>:<StaticPaper {...props}/>;
}
