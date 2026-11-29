import { mediaSrc } from "../lib/mediaSrc";
import { LibraryRoomSwitch, type LibraryRoom } from "../components/LibraryRoomSwitch";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, Type, ImagePlus, MousePointer2, BookOpen, ChevronLeft, ChevronRight, Pencil, X } from "lucide-react";
import { DiaryBook } from "./DiaryBook";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { DiaryPaper, waitForDiaryPhotos } from "./DiaryPaper";
import { emptyDiary, readSpread, useSketchbook, type DiaryDocument, type DiaryPage } from "./diaryStore";
import "./diaryRoom.css";
import { PenWheel, sketchPens } from "./PenWheel";
import { DiaryFontPicker } from "./DiaryFontPicker";



function MiniSpread({document}:{document?:DiaryDocument}){
  return <span className="diary-mini" aria-hidden="true">{[0,1].map(side=>{
    const page=document?.pages[side];
    return <span className="diary-mini-leaf" key={side}>
      {page?.text&&<span className="diary-mini-writing">{page.text.slice(0,90)}</span>}
      {page?.images.map(image=><img key={image.id} src={mediaSrc(image.src)} alt="" draggable={false}
        style={{left:image.x/6+"%",top:image.y/8+"%",width:image.width/6+"%",height:image.height/8+"%"}}/>)}
      {!!page?.strokes.length&&<svg viewBox="0 0 600 800" preserveAspectRatio="none">{page.strokes.map(line=>
        <polyline key={line.id} fill="none" stroke={line.color} strokeWidth={Math.max(7,line.width)} points={line.points.map(p=>p.x+","+p.y).join(" ")}/>)}</svg>}
    </span>;
  })}</span>;
}

export function DiaryRoom({onExit,onNavigate,rooms=["spaces","diary"]}:{onExit:()=>void;onNavigate?:(room:LibraryRoom,direction:number)=>void;rooms?:readonly LibraryRoom[]}){
  const book=useSketchbook();
  const {index:spread,count}=book;
  const [cache,setCache]=useState<Record<number,DiaryDocument>>({});
  const [jumpTo,setJumpTo]=useState("");
  const [color,setColor]=useState(sketchPens[0].color);
  const [tool,setTool]=useState<"select"|"type"|"pen">("type");
  const [photoPage,setPhotoPage]=useState<0|1>(0);
  function trackPage(target: EventTarget) {
    const face = (target as Element).closest<HTMLElement>("[data-face]");
    if (face) setPhotoPage(face.dataset.face === "1" ? 1 : 0);
  }
  const [penWidth,setPenWidth]=useState(2.5);
  const [wheel,setWheel]=useState<{x:number;y:number}|null>(null);
  const closeWheel=useCallback(()=>setWheel(null),[]);
  const [indexOpen,setIndexOpen]=useState(false),[indexStart,setIndexStart]=useState(0);
  const indexPanel=useRef<HTMLDivElement>(null),indexButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!indexOpen)return;
    indexPanel.current?.querySelector<HTMLInputElement>("input")?.focus();
    const outside=(e:PointerEvent)=>{if(!indexPanel.current?.contains(e.target as Node)&&!indexButton.current?.contains(e.target as Node))setIndexOpen(false);};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"){setIndexOpen(false);indexButton.current?.focus();}};
    document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",key);
    return ()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",key);};
  },[indexOpen]);
  const photoFile=useRef<HTMLInputElement>(null);

  const changing=useRef(false);
  const imports=useRef(new Set<number>());
  const [importBusy,setImportBusy]=useState(false);
  function photoBusy(side:number,busy:boolean){
    if(busy)imports.current.add(side);else imports.current.delete(side);
    setImportBusy(imports.current.size>0);
  }
  useWindowCloseSave(async()=>{await waitForDiaryPhotos();return book.flush();});
  useEffect(()=>{
    let alive=true;
    if(!book.loaded)return;
    setCache(old=>Object.fromEntries(Object.entries(old).filter(([key])=>Math.abs(Number(key)-spread)<=8)));
    const around=Array.from({length:17},(_,n)=>spread-8+n);
    const shown=indexOpen?Array.from({length:8},(_,n)=>indexStart+n):[];
    for(const i of new Set([...around,...shown].filter(n=>n>=0&&n<count))){
      if(i!==spread)void readSpread(i).then(doc=>{if(alive)setCache(old=>({...old,[i]:doc}));}).catch(()=>{});
    }
    return ()=>{alive=false;};
  },[spread,count,book.loaded,indexStart,indexOpen]);
  async function jump(index:number){
    setWheel(null);
    if(index===spread)return true;
    if(imports.current.size||changing.current||!book.loaded||!Number.isInteger(index)||index<0||index>count)return false;
    changing.current=true;
    try{
      setCache(old=>({...old,[spread]:book.document}));
      return index===count?await book.appendSpread():await book.changeSpread(index);
    }finally{changing.current=false;}
  }
  function selectSide(side:0|1){
    setPhotoPage(side);
    document.querySelectorAll<HTMLButtonElement>(".db-mobile-pages button")[side]?.click();
  }
  async function goToPage(){
    const n=Number(jumpTo);
    if(!Number.isInteger(n)||n<1||n>2*count)return;
    if(await jump(Math.floor((n-1)/2))){selectSide((n-1)%2 as 0|1);setJumpTo("");setIndexOpen(false);}
  }
  async function leave(){if(!imports.current.size && !changing.current && await book.flush())onExit();}
  const update=book.update;
  const current=useRef(book.document);
  current.current=book.document;
  const updatePage=useCallback((side:0|1,page:DiaryPage)=>{
    const pages:[DiaryPage,DiaryPage]=[...current.current.pages];
    pages[side]=page;
    const next={...current.current,pages};
    current.current=next;update(next);
  },[update]);
  function renderPage(index:number,interactive:boolean){
    const leaf=Math.floor(index/2),side=(index-2*leaf) as 0|1;
    const data=leaf===spread?book.document:cache[leaf]??emptyDiary();
    return <DiaryPaper page={data.pages[side]} date={String(leaf)} pageNumber={side} folio={index+1}
      interactive={interactive&&leaf===spread&&book.loaded} pasteTarget={photoPage===side} tool={tool} color={color} penWidth={penWidth} onToolMenu={(x,y)=>setWheel({x,y})}
      onInkCommit={parts=>{if(leaf!==spread)return;const previous=current.current;const pages=previous.pages.map((p,i)=>({...p,strokes:[...p.strokes,...parts[i]]})) as [DiaryPage,DiaryPage];const next={...previous,pages};current.current=next;update(next);}}
      onImportBusy={busy=>photoBusy(side,busy)} onChange={page=>{if(leaf===spread)updatePage(side,page);}}/>;
  }
  function miniature(index:number){
    const range=(2*index+1)+"–"+(2*index+2);
    return <button key={index} type="button" aria-label={"Open pages "+range} title={"Pages "+range}
      aria-current={index===spread?"page":undefined} disabled={importBusy} onClick={async()=>{if(await jump(index))setIndexOpen(false);}}>
      <MiniSpread document={index===spread?book.document:cache[index]}/><span>{range}</span></button>;
  }
  const start=Math.max(0,Math.min(spread-3,count-8));
  const thumbs=Array.from({length:Math.min(8,count)},(_,i)=>i+start);
  const photos=thumbs.flatMap(index=>(index===spread?book.document:cache[index])?.pages.flatMap((page,side)=>
    page.images.map(image=>({image,index,side:side as 0|1})))??[]);
  return <main className="diary-room" data-library-room="diary" aria-label="Sketchbook">
    <header className="diary-room-head">
      {onNavigate ? <LibraryRoomSwitch room="diary" rooms={rooms} onSelect={async(next,direction)=>{if(!imports.current.size && !changing.current && await book.flush())onNavigate(next,direction);}}/> : <button type="button" disabled={importBusy} onClick={()=>void leave()}><ArrowLeft size={15}/>Spaces</button>}
      {!onNavigate && <h1>Sketchbook</h1>}
      <div className="sketch-header-actions">
        <button ref={indexButton} type="button" aria-expanded={indexOpen} aria-label="Page index" onClick={()=>{setIndexStart(Math.floor(spread/8)*8);setIndexOpen(v=>!v);setWheel(null);}}><BookOpen size={15}/>Pages</button>
        <button className="sketch-add" type="button" disabled={!book.loaded||importBusy} onClick={()=>void jump(count)}><Plus size={15}/>Add pages</button>
      </div>
    </header>
    {indexOpen&&<div ref={indexPanel} className="sketch-index" role="dialog" aria-label="Page index">
      <div className="sketch-index-title"><strong>Page index</strong><button type="button" aria-label="Close index" onClick={()=>{setIndexOpen(false);indexButton.current?.focus();}}><X size={16}/></button></div>
      <form onSubmit={e=>{e.preventDefault();void goToPage();}}><label>Go to page <input aria-label="Go to page" type="number" min={1} max={2*count} value={jumpTo} placeholder={String(spread*2+1)} onChange={e=>setJumpTo(e.target.value)}/></label>
      <span>of {count*2}</span><button type="submit" disabled={!jumpTo||importBusy}>Go</button></form>
      <nav className="sketch-film" aria-label="Page thumbnails">{Array.from({length:Math.min(8,count-indexStart)},(_,i)=>miniature(indexStart+i))}</nav>
      {count>8&&<div className="sketch-index-nav"><button type="button" aria-label="Previous eight spreads" disabled={!indexStart} onClick={()=>setIndexStart(v=>Math.max(0,v-8))}><ChevronLeft size={16}/></button>
      <span>Pages {indexStart*2+1}–{Math.min(indexStart+8,count)*2}</span><button type="button" aria-label="Next eight spreads" disabled={indexStart+8>=count} onClick={()=>setIndexStart(v=>v+8)}><ChevronRight size={16}/></button></div>}
    </div>}
    <div className="diary-book-row" onPointerDownCapture={e=>trackPage(e.target)} onFocusCapture={e=>trackPage(e.target)}><DiaryBook onSideChange={setPhotoPage} disabled={importBusy||!book.loaded} spreadIndex={spread} onSpreadChange={jump} renderPage={renderPage}/></div>
    <div className="diary-writing-tools" role="toolbar" aria-label="Sketchbook tools">
      <button type="button" aria-pressed={tool==="type"} onClick={()=>setTool("type")}><Type size={16}/>Type</button>
      {tool==="type"&&<DiaryFontPicker value={book.document.pages[photoPage].font} pageNumber={spread*2+photoPage+1} onChange={font=>updatePage(photoPage,{...current.current.pages[photoPage],font})}/>}
      <button type="button" aria-label="Pen tools" title="Draw or adjust your pen" aria-pressed={tool==="pen"} onClick={e=>{
        const r=e.currentTarget.getBoundingClientRect();setTool("pen");setWheel({x:r.left+r.width/2,y:r.top-112});
      }}><Pencil size={16} style={{color:tool==="pen"?color:undefined}}/>Pen</button>
      <i aria-hidden="true"/>
      <button type="button" aria-label="Arrange" title="Move or resize photos and ink" aria-pressed={tool==="select"} onClick={()=>setTool("select")}><MousePointer2 size={16}/>Arrange</button>
      <button type="button" title="Add photo to the last touched page" onClick={()=>photoFile.current?.click()}><ImagePlus size={16}/>Photo</button>
      <input hidden multiple type="file" accept="image/*" ref={photoFile} onChange={e=>{
        const files=Array.from(e.target.files??[]);e.target.value="";
        if(files.length){setTool("select");window.dispatchEvent(new CustomEvent("diary-add-photos",{detail:{files,date:String(spread),pageNumber:photoPage}}));}
      }}/>
    {importBusy&&<span role="status">Adding photo…</span>}</div>
    <footer className="sketch-footer">
      {photos.length>0&&<nav className="sketch-photo-strip" aria-label="Photos on nearby pages">{photos.map(({image,index,side})=>
        <button key={index+"-"+image.id} type="button" title={image.label+" · page "+(2*index+side+1)}
          aria-label={"Show "+image.label+" on page "+(2*index+side+1)} onClick={async()=>{
            if(!await jump(index))return;
            setTool("select");selectSide(side);
          }}><img alt="" src={mediaSrc(image.src)}/></button>)}</nav>}
    </footer>
    {wheel&&<PenWheel point={wheel} width={penWidth} color={color} onColor={setColor} onWidth={setPenWidth} onTool={setTool} onPhoto={()=>photoFile.current?.click()} onClose={closeWheel}/>}
    {!!book.error&&<div className="diary-save-error" role="alert">{book.error}
      <button type="button" onClick={()=>void (book.conflict?book.reload():book.retry())}>{book.conflict?"Load saved pages":"Retry"}</button></div>}
  </main>;
}
