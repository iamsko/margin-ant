import { confirmRemoval } from "../components/HoldDelete";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, BookMarked, ChevronLeft, ChevronRight, Highlighter, List, Minus, Plus, Scan, Search, PanelRightOpen, SendHorizontal, Headphones, Trash2, X } from "lucide-react";
import { deleteBookMark, listBookMarks, saveBookMark, saveBookProgress, type Book, type BookMark } from "./books";
import { getPdfInfo, getPdfPage, isPdfPasswordError, releasePdf } from "./pdfEngine";
import { readReflow, type ReflowDocument, type ReflowPage } from "./reflow";
import { bookmarkPreview, excerpt, paintMarks, parsePlace, rangeAt, samePlace, scrollPlace, selectedText, visiblePlace, type Place } from "./locations";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { BookmarkRibbon } from "./BookmarkRibbon";
import { SIDEKICK_OPEN } from "../sidekick/SidekickPane";
import { setBookContext } from "../agent/liveContext";
import { EditionSettings, usePrintEdition, type EditionPreferences } from "./printEdition";
import { measureSpread, printedLeaf, turnToSpread } from "./printPagination";
import { BookNavigation, type NavigationTab } from "./BookNavigation";
import { BookSearch } from "./BookSearch";
import { BookEdge } from "./BookEdge";
import { FoldoutPanel, prepareFoldoutFigures, useFoldout } from "./Foldout";
import { NarrationControls, readFromSelection } from "./NarrationControls";
import "./reader.css";
import "./readerFeatures.css";
import "./bookIndex.css";

type PdfPage = Awaited<ReturnType<typeof getPdfPage>>;
type Page = {index:number;pdf?:PdfPage;flow?:ReflowPage};
const message = (e:unknown) => e instanceof Error ? e.message : String(e);
const cap = (value:number,min:number,max:number) => Math.max(min, Math.min(max,value));
function populatePdf(root:HTMLElement,page:PdfPage) {
  root.replaceChildren();
  const image=document.createElement("img");
  image.className="reader-pdf-image";image.src=page.image;image.alt=page.text.length ? "" : "Scanned page";image.draggable=false;
  image.width=Math.round(page.width);image.height=Math.round(page.height);
  root.append(image);
  const layer=document.createElement("div");layer.className="reader-pdf-text";
  const measurement=document.createElement("canvas").getContext("2d");
  if (measurement) measurement.font="100px sans-serif";
  page.text.forEach((run,i)=>{
    const span=document.createElement("span");
    span.className="reader-text-run";
    span.textContent=run.text;
    span.style.left=100*run.x/page.width+"%";span.style.top=100*run.y/page.height+"%";
    span.style.fontSize=100*run.height/page.width+"cqw";
    const natural=measurement?measurement.measureText(run.text).width*run.height/100:0;
    if (natural>0) span.style.transform="scaleX("+run.width/natural+")";
    layer.append(span);
    if(i+1<page.text.length) layer.append(document.createTextNode(" "));
  });
  root.append(layer);
}

interface PageRequest { place:Place;serial:number;preserveProgress?:boolean;markId?:string;revealRange?:boolean }
type Passage=NonNullable<ReturnType<typeof selectedText>>;
type MarkTools={left:number;top:number;section:number;range:Passage|null;ids:string[]};
function markId() {
  if(typeof crypto.randomUUID==="function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
}
type ReaderProps = {book:Book;onClose:()=>void;onExcerpt?:(clip:{title:string;text:string})=>void};
export function BookReader(props: ReaderProps) {
  return <ReaderSession key={props.book.id} {...props} />;
}

function ReaderSession({book,onClose,onExcerpt}: ReaderProps) {
  const isPdf=book.format==="pdf";
  const [titles,setTitles]=useState<string[]>([]);
  const [reflow,setReflow]=useState<ReflowDocument|null>(null);
  const [request,setRequest]=useState<PageRequest>(()=>({place:parsePlace(book.position),serial:0,preserveProgress:true}));
  const [page,setPage]=useState<Page|null>(null);
  const [retry,setRetry]=useState(0);
  const [marks,setMarks]=useState<BookMark[]>([]);
  const [marksStatus,setMarksStatus]=useState<"loading"|"ready"|"error">("loading");
  const [marksError,setMarksError]=useState("");
  const readGeneration=useRef(0);
  const mutating=useRef(false);
  const pendingMark=useRef<Promise<boolean>|null>(null);
  const retryPendingMark=useRef<(()=>Promise<boolean>)|null>(null);
  const pendingClose=useRef<Promise<boolean>|null>(null);
  const [tools,setTools]=useState<MarkTools|null>(null);
  const [viewPlace,setViewPlace]=useState<Place>(()=>parsePlace(book.position));
  const pinnedHere=useRef<{place:Place;top:number;id?:string}|null>(null);
  const toolbarRef=useRef<HTMLDivElement>(null);
  const layoutRef=useRef<HTMLDivElement>(null);
  const [panel,setPanel]=useState<NavigationTab|null>(null);
  const navOrigin=useRef<HTMLButtonElement|null>(null);
  const [removedMark,setRemovedMark]=useState<BookMark|null>(null);
  const [searchOpen,setSearchOpen]=useState(false);
  const [ocrRevision,setOcrRevision]=useState(0);
  const searchButton=useRef<HTMLButtonElement>(null);
  const [zoom,setZoom]=useState(1);
  const [choice,setChoice]=useState<ReturnType<typeof selectedText>>(null);
  // Highlights and selections go to the Sidekick of the note you have open in Notes.
  const sendToSidekick=(quote:string)=>{
    const text=quote.trim();if(!text)return;
    if(onExcerpt){onExcerpt({text,title:book.title});return;}
    const html="<p>"+text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")+"</p>";
    window.dispatchEvent(new CustomEvent(SIDEKICK_OPEN,{detail:{text,html,width:Math.round(Math.min(440,Math.max(240,text.length*2.2)))}}));
  };
  const [color,setColor]=useState("amber");
  const [areaMode,setAreaMode]=useState(false);
  const [area,setArea]=useState<number[]|null>(null);
  const [feedback,setFeedback]=useState("");
  const [failure,setFailure]=useState("");
  const [locked,setLocked]=useState(false);
  const [password,setPassword]=useState("");
  const submittedPassword=useRef<string|undefined>(undefined);
  const [markBusy,setMarkBusy]=useState(false);
  const [markRetry,setMarkRetry]=useState<{operation:()=>Promise<void>;failureMessage:string}|null>(null);
  const [closing,setClosing]=useState(false);
  const [percent,setPercent]=useState(Math.round(book.progress*100));
  const viewport=useRef<HTMLDivElement>(null),article=useRef<HTMLElement>(null);
  const gesture=useRef<{x:number;y:number}|null>(null);
  const lastPlace=useRef<Place>(parsePlace(book.position));
  const progress=useRef(book.progress);
  const dirty=useRef(false);
  const saveTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const write=useRef<Promise<void>>(Promise.resolve());
  const active=useRef(true);
  const restoring=useRef(false);
  const section=cap(request.place.section,0,Math.max(0,titles.length-1));
  const sectionRef=useRef(section);sectionRef.current=section;
  const currentPage=page?.index===section?page:null;
  const foldout=useFoldout({reflow,section,title:titles[section] || "",pdf:currentPage?.pdf,onError:setFeedback});
  const applied=useRef<{page:Page;serial:number}|null>(null);
  const painted=useRef<{page:Page;root:HTMLElement;highlights:string}|null>(null);
  const flush=useCallback(async()=>{
    clearTimeout(saveTimer.current);
    if(!dirty.current)return write.current;
    dirty.current=false;
    const snapshot=lastPlace.current,amount=progress.current;
    const next=write.current.catch(()=>{}).then(()=>saveBookProgress(book.id,snapshot,amount));
    write.current=next;
    try {await next;}catch(error){if(lastPlace.current===snapshot)dirty.current=true;throw error;}
  },[book.id]);
  const track=useCallback((place:Place,preserveProgress=false)=>{
    if(!titles.length)return;
    if (!preserveProgress && progress.current<1) progress.current=cap((place.section+place.fraction)/titles.length,0,1);
    setViewPlace(place);
    lastPlace.current=place;dirty.current=true;setPercent(Math.round(progress.current*100));
    clearTimeout(saveTimer.current);
    saveTimer.current=setTimeout(()=>{void flush().catch(e=>{if(active.current)setFeedback("Couldn’t save your place. "+message(e));});},300);
  },[titles,flush]);
  const isEpub=book.format==="epub";
  const viewportOffset=()=>{
    if(article.current?.dataset.edition==="print" && article.current.parentElement){
      return article.current.parentElement.getBoundingClientRect().left-article.current.getBoundingClientRect().left;
    }
    return viewport.current?.scrollTop ?? 0;
  };
  const edition=usePrintEdition(book.id,isEpub,article,currentPage,lastPlace,()=>{
    if(restoring.current || !article.current || !viewport.current)return;
    pinnedHere.current=null;setTools(null);setChoice(null);
    track(visiblePlace(viewport.current,article.current,section));
  });
  const fontPixels=isEpub?edition.settings.size:Math.round(18*zoom);
  useEffect(()=>{
    active.current=true;
    viewport.current?.focus({preventScroll:true});
    const onHide=()=>{void flush().catch(()=>{});};
    window.addEventListener("pagehide",onHide);
    return ()=>{active.current=false;window.removeEventListener("pagehide",onHide);onHide();};
  },[flush]);

  useEffect(()=>{
    const abort=new AbortController();
    setFailure("");setLocked(false);setPage(null);setReflow(null);setTitles([]);
    (async()=>{
      if(isPdf){
        const info=await getPdfInfo(book,submittedPassword.current);
        if(!abort.signal.aborted){
          submittedPassword.current=undefined;setPassword("");
          setTitles(Array.from({length:info.pages},(_,i)=>"Page "+(i+1)));
        }
      }else{
        const doc=await readReflow(book,abort.signal);
        if(!abort.signal.aborted){setReflow(doc);setTitles(doc.titles);}
      }
    })().catch(e=>{if(!abort.signal.aborted){
      submittedPassword.current=undefined;
      setLocked(isPdf && isPdfPasswordError(e));setFailure(message(e));
    }});
    return ()=>{abort.abort();if(isPdf)releasePdf(book);};
  },[book.id,isPdf,retry]);
  const loadMarks=useCallback(async()=>{
    if(mutating.current)return;
    const version=++readGeneration.current;
    setMarksStatus("loading");setMarksError("");
    try{
      const loaded=await listBookMarks(book.id);
      if(version!==readGeneration.current || !active.current)return;
      setMarks(previous=>previous.length===loaded.length && previous.every((m,i)=>m.id===loaded[i].id && m.color===loaded[i].color && m.label===loaded[i].label && m.quote===loaded[i].quote && samePlace(parsePlace(m.location),parsePlace(loaded[i].location)))?previous:loaded);
      setMarksStatus("ready");
    }catch(err){if(version===readGeneration.current && active.current){setMarksStatus("error");setMarksError(message(err));}}
  },[book.id]);
  useEffect(()=>{void loadMarks();return ()=>{readGeneration.current++;};},[loadMarks]);

  useEffect(()=>{
    if(!titles.length)return;
    let cancelled=false, loaded:ReflowPage|undefined;
    setFailure(""); setChoice(null);setArea(null);setAreaMode(false);
    (async()=>{
      if(isPdf){
        const width=Math.min(840,viewport.current?.clientWidth || 840)*zoom;
        const pdf=await getPdfPage(book,section,1.25,width*Math.max(1,window.devicePixelRatio || 1)*1.4);
        if(!cancelled)setPage({index:section,pdf});
      }else if(reflow){
        loaded=await reflow.load(section);
        if(cancelled){loaded.release();return;}
        setPage({index:section,flow:loaded});
      }
    })().catch(e=>{if(!cancelled)setFailure(message(e));});
    return ()=>{cancelled=true;loaded?.release();};
  },[section,titles,reflow,isPdf,book.id,isPdf ? zoom : 1,ocrRevision]);

  useLayoutEffect(()=>{
    const root=article.current,stage=viewport.current;
    if(!currentPage || !root || !stage)return;
    const local=marks.filter(m=>m.kind==="highlight" && parsePlace(m.location).section===section);
    const highlights=JSON.stringify(local.map(m=>[m.id,parsePlace(m.location),m.color]));
    if(painted.current?.page!==currentPage || painted.current.root!==root){
      if(currentPage.pdf)populatePdf(root,currentPage.pdf);
      else root.innerHTML=currentPage.flow?.html || "";
    }else{
      if(painted.current.highlights===highlights)return;
      for(const ink of root.querySelectorAll("mark.reader-ink[data-mark-ids]"))ink.replaceWith(...Array.from(ink.childNodes));
      for(const box of root.querySelectorAll(".reader-area-box[data-mark-ids]"))box.remove();
      root.normalize();
    }
    painted.current={page:currentPage,root,highlights};
    paintMarks(root,local);
    if(currentPage.flow)prepareFoldoutFigures(root);
    if(currentPage.pdf) for(const m of local){
      const rect=parsePlace(m.location).rect;
      if(!rect)continue;
      const box=document.createElement("span");box.className="reader-area-box";box.dataset.color=m.color;
      box.dataset.markIds=JSON.stringify([m.id]);box.tabIndex=0;box.setAttribute("role","button");
      box.setAttribute("aria-label","Edit highlighted page area");box.title="Edit highlighted page area";
      box.style.left=rect[0]*100+"%";box.style.top=rect[1]*100+"%";box.style.width=rect[2]*100+"%";box.style.height=rect[3]*100+"%";
      root.append(box);
    }
  },[currentPage,marks,section]);

  useLayoutEffect(()=>{
    const stage=viewport.current,root=article.current;
    if(!currentPage || !stage || !root)return;
    applied.current={page:currentPage,serial:request.serial}; restoring.current=true;
    const place={...request.place,section};
    const reveal=request.markId ? Array.from(root.querySelectorAll<HTMLElement>("[data-mark-ids]")).filter(el=>(JSON.parse(el.dataset.markIds!) as string[]).includes(request.markId!)) : [];
    for(const el of reveal)el.classList.add("is-saved-target");
    if((request.markId || request.revealRange) && !place.rect && place.start!==undefined && typeof Highlight!=="undefined" && CSS.highlights){
      const range=rangeAt(root,place.start,place.end ?? Math.min(place.start+32,root.textContent?.length||0));
      if(range) CSS.highlights.set("folio-saved-target",new Highlight(range));
    }
    const clearReveal=()=>{for(const el of reveal)el.classList.remove("is-saved-target");globalThis.CSS?.highlights?.delete("folio-saved-target");};
    const revealTimer=request.markId || request.revealRange?setTimeout(clearReveal,1600):undefined;
    const restore=()=>{scrollPlace(stage,root,place);pinnedHere.current={place,top:viewportOffset(),id:request.markId};};
    restore();track(place,request.preserveProgress);
    let settle=0;
    const frame=requestAnimationFrame(()=>{
      restore();
      settle=requestAnimationFrame(()=>{restoring.current=false;});
    });
    // Images may acquire dimensions after mount (notably figures inside EPUBs).
    const onImage=()=>{if(restoring.current || lastPlace.current===place)restore();};
    root.addEventListener("load",onImage,true);
    return ()=>{cancelAnimationFrame(frame);cancelAnimationFrame(settle);clearTimeout(revealTimer);clearReveal();restoring.current=false;root.removeEventListener("load",onImage,true);};
  },[currentPage,request,section,track]);

  const openTools=useCallback((ids:string[],range:Passage|null,bounds:DOMRect,keyboard=false)=>{
    const frame=layoutRef.current?.getBoundingClientRect();if(!frame)return;
    const left=cap(bounds.left-frame.left,8,Math.max(8,frame.width-288));
    const top=cap(bounds.bottom-frame.top+7,8,Math.max(8,frame.height-(range?125:95)-Math.min(ids.length,3)*40));
    setTools({ids,range,section,left,top});
    if(keyboard)requestAnimationFrame(()=>toolbarRef.current?.querySelector<HTMLButtonElement>(".reader-mark-action button")?.focus({preventScroll:true}));
  },[section]);
  const closeTools=(restoreFocus=false)=>{
    const id=tools?.ids[0];
    setTools(null);
    if(restoreFocus){
      const node=id && Array.from(article.current?.querySelectorAll<HTMLElement>("[data-mark-ids]") ?? []).find(el=>(JSON.parse(el.dataset.markIds!) as string[]).includes(id));
      (node || viewport.current)?.focus({preventScroll:true});
    }
  };
  useEffect(()=>{
    const update=()=>{
      if(toolbarRef.current?.contains(document.activeElement))return;
      const root=article.current,selection=window.getSelection();
      const range=root?selectedText(root):null;setChoice(range);
      if(!range || !selection || !selection.rangeCount){setTools(old=>old?.range?null:old);return;}
      const rect=selection.getRangeAt(0).getBoundingClientRect();
      const ids=marks.filter(mark=>{
        const p=parsePlace(mark.location);
        return mark.kind==="highlight" && p.section===section && !p.rect && p.start!==undefined && p.end!==undefined && p.start<range.end && p.end>range.start;
      }).map(mark=>mark.id);
      openTools(ids,range,rect);
    };
    document.addEventListener("selectionchange",update);
    const outside=(event:PointerEvent)=>{
      const target=event.target as Element;
      if(!toolbarRef.current?.contains(target) && !target.closest("[data-mark-ids]"))setTools(null);
    };
    document.addEventListener("pointerdown",outside);
    return ()=>{document.removeEventListener("selectionchange",update);document.removeEventListener("pointerdown",outside);};
  },[marks,section,openTools]);

  const go=(place:Place,mark?:BookMark,revealRange=false)=>{
    if(!titles.length)return;
    if(!retryPendingMark.current)setFeedback(mark?(mark.kind==="bookmark"?"Opened bookmark.":"Opened highlight."):"");
    setAreaMode(false);setArea(null);setTools(null);setChoice(null);pinnedHere.current=null;
    window.getSelection()?.removeAllRanges();
    const target={...place,section:cap(place.section,0,titles.length-1)};
    track(target);setRequest(r=>({place:target,serial:r.serial+1,markId:mark?.id,revealRange}));
  };
  const flip=(n:number)=>{if(n>=0 && n<titles.length)go({section:n,fraction:0});};
  const turnPage=(direction:-1|1)=>{
    if(edition.paged && article.current){
      const spread=measureSpread(article.current);
      if(spread && turnToSpread(article.current,spread.index+direction,spread)){
        window.getSelection()?.removeAllRanges();
        return;
      }
      if(direction<0 && section>0){go({section:section-1,fraction:1});return;}
    }
    flip(section+direction);
  };
  const canPrevious=!!titles.length && (section>0 || (edition.paged && edition.spread.index>0));
  const canNext=!!titles.length && (section<titles.length-1 || (edition.paged && edition.spread.index<edition.spread.count-1));
  const firstLeaf=edition.spread.index*edition.spread.columns+1;
  const lastLeaf=Math.min(edition.spread.pages,firstLeaf+edition.spread.columns-1);
  const settleWrites=useCallback(()=>{
    if(pendingClose.current)return pendingClose.current;
    setClosing(true);
    const task=(async()=>{
      try{
        const markWrite=pendingMark.current;
        if(markWrite){if(!await markWrite)return false;}
        else if(retryPendingMark.current && !await retryPendingMark.current())return false;
        do {await flush();} while(dirty.current);
        return true;
      }catch(e){
        setFeedback("Couldn’t save your reading position. Try closing again to retry. "+message(e));return false;
      }finally{if(active.current)setClosing(false);}
    })();
    pendingClose.current=task;
    void task.then(()=>{if(pendingClose.current===task)pendingClose.current=null;});
    return task;
  },[flush]);
  useWindowCloseSave(settleWrites);
  const close=async()=>{
    if(pendingClose.current)return;
    if(await settleWrites())onClose();
  };
  const changeMark=(operation:()=>Promise<void>,failureMessage:string,closeRetry=false):Promise<boolean>|undefined=>{
    if(mutating.current || (!closeRetry && pendingClose.current) || marksStatus!=="ready")return;
    mutating.current=true;setMarkBusy(true);setMarkRetry(null);retryPendingMark.current=null;
    const task=Promise.resolve().then(operation).then(()=>true).catch(error=>{
      setFeedback(failureMessage+" "+message(error));setMarkRetry({operation,failureMessage});
      retryPendingMark.current=async()=>await changeMark(operation,failureMessage,true) ?? false;
      return false;
    }).finally(()=>{
      mutating.current=false;pendingMark.current=null;
      if(active.current)setMarkBusy(false);
    });
    pendingMark.current=task;return task;
  };
  const add=async(kind:BookMark["kind"],where:Place,quote="",label=titles[section])=>{
    const same=marks.find(m=>m.kind===kind && samePlace(parsePlace(m.location),where));
    if(same){setFeedback(kind==="bookmark"?"Place already saved.":"This passage is already highlighted.");return;}
    const originalTop=viewportOffset();
    const input={id:markId(),kind,location:where,quote:excerpt(quote,4000),label:excerpt(label||"Section "+(where.section+1),500),color};
    return changeMark(async()=>{
      const saved=await saveBookMark(book.id,input);
      setMarks(old=>[...old.filter(m=>m.id!==saved.id),saved]);
      setRemovedMark(null);
      if(kind==="highlight" && quote)sendToSidekick(quote);
      setFeedback(kind==="bookmark"?"Place saved in Bookmarks.":"Highlight saved.");setTools(null);setChoice(null);window.getSelection()?.removeAllRanges();
      if(kind==="bookmark"){
        if(where.section===sectionRef.current && viewport.current && Math.abs(viewportOffset()-originalTop)<=1){
          pinnedHere.current={place:where,top:viewportOffset(),id:saved.id};track(where);
        }
        try{await flush();}catch(e){setFeedback("Bookmark saved. Couldn’t update the reading position. "+message(e));}
      }
    },"Couldn’t save this passage. Try saving it again.");
  };
  const del=async(id:string,returnFocus=false)=>{
    const mark=marks.find(m=>m.id===id);
    if(!await confirmRemoval(mark?.kind==="bookmark"?"Delete bookmark?":"Delete highlight?"))return;
    return changeMark(async()=>{
      await deleteBookMark(book.id,id);setMarks(old=>old.filter(m=>m.id!==id));
      setRemovedMark(mark ?? null);
      setTools(null);setChoice(null);window.getSelection()?.removeAllRanges();
      setFeedback(mark?.kind==="bookmark"?"Bookmark removed.":"Highlight removed.");
      if(returnFocus)requestAnimationFrame(()=>viewport.current?.focus({preventScroll:true}));
    },"Couldn’t remove this passage. Try removing it again.");
  };
  const undoRemoval=()=>{
    const original=removedMark;
    if(!original)return;
    void changeMark(async()=>{
      const saved=await saveBookMark(book.id,original);
      setMarks(old=>[...old.filter(m=>m.id!==saved.id),saved].sort((a,b)=>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)));
      setRemovedMark(null);
      setFeedback(saved.kind==="bookmark"?"Bookmark restored.":"Highlight restored.");
    },"Couldn't restore this passage.");
  };
  const here=()=>viewport.current && article.current?visiblePlace(viewport.current,article.current,section):{section,fraction:0};
  const changeEdition=(settings:EditionPreferences)=>{
    const place=here();
    if(viewport.current)viewport.current.scrollTop=0;
    edition.setSettings(settings);
    setTools(null);setRequest(r=>({place,serial:r.serial+1,preserveProgress:true}));
  };
  const adjustZoom=(by:number)=>{
    if(isEpub){changeEdition({...edition.settings,size:cap(fontPixels+Math.sign(by),13,36)});return;}
    const location=here();
    setRequest(r=>({place:location,serial:r.serial+1,preserveProgress:true}));
    setZoom(z=>cap(Math.round((z+by)*10)/10,.7,2));
  };
  // Tell the Sidekick's AI which page is open and what is selected on it.
  const keptWords=useRef("");
  useEffect(()=>{keptWords.current="";},[section]);
  useEffect(()=>{if(choice)keptWords.current=choice.quote;},[choice]);
  useEffect(()=>{
    if(onExcerpt)return;
    if(!currentPage){setBookContext(null);return;}
    setBookContext({title:book.title,place:titles[section]||"",selection:choice?.quote||keptWords.current,
      readText:()=>(article.current?.innerText||"").replace(/[ \t]+/g," ").replace(/\n{3,}/g,"\n\n").trim().slice(0,40000)});
  },[currentPage,choice,section,titles,book.title,onExcerpt]);
  useEffect(()=>()=>{if(!onExcerpt)setBookContext(null);},[onExcerpt]);
  const addHighlight=(passage?:Passage)=>{const range=passage ?? choice ?? (article.current && selectedText(article.current));if(range)void add("highlight",{...here(),start:range.start,end:range.end},range.quote);};
  const bookmarks=marks.filter(m=>m.kind==="bookmark");
  const highlights=marks.filter(m=>m.kind==="highlight");
  const findBookmark=(place:Place,range:Passage|null)=>{
    const match=(target:Place)=>bookmarks.find(m=>samePlace(parsePlace(m.location),target));
    if(range)return match({...place,start:range.start,end:range.end});
    const pin=pinnedHere.current;
    if(pin && pin.place.section===place.section && viewport.current && Math.abs(pin.top-viewportOffset())<=1){
      const saved=bookmarks.find(m=>m.id===pin.id) ?? match(pin.place);if(saved)return saved;
    }
    return match(place);
  };
  const currentBookmark=findBookmark(viewPlace,choice);
  const bookmark=(toggle:boolean)=>{
    if(!currentPage || marksStatus!=="ready" || markBusy)return;
    const range=article.current?selectedText(article.current):null;
    const visible=here();
    const saved=findBookmark(visible,range);
    if(saved){
      if(toggle){void del(saved.id);return;}
      void flush().then(()=>setFeedback("This place is already in Bookmarks.")).catch(e=>setFeedback(message(e)));return;
    }
    const place=range?{...visible,start:range.start,end:range.end}:visible;
    const sample=range?.quote ?? (article.current ? bookmarkPreview(article.current,place) : "");
    void add("bookmark",place,sample);
  };
  const closePanel=(reading=false)=>{
    setPanel(null);
    requestAnimationFrame(()=>(reading?viewport.current:navOrigin.current)?.focus({preventScroll:true}));
  };
  const openPanel=(tab:NavigationTab,origin:HTMLButtonElement)=>{
    setSearchOpen(false);setTools(null);navOrigin.current=origin;
    if(panel===tab){closePanel();return;}
    setPanel(tab);
  };
  const jumpMark=(mark:BookMark)=>{go(parsePlace(mark.location),mark);closePanel(true);};
  const point=(e:React.PointerEvent<HTMLElement>)=>{
    const box=e.currentTarget.getBoundingClientRect();
    return {x:cap((e.clientX-box.left)/box.width,0,1),y:cap((e.clientY-box.top)/box.height,0,1)};
  };
  const rectAt=(p:{x:number;y:number},q:{x:number;y:number})=>[Math.min(p.x,q.x),Math.min(p.y,q.y),Math.abs(p.x-q.x),Math.abs(p.y-q.y)];
  const follow=async(event:React.MouseEvent)=>{
    const node=event.target as HTMLElement;
    const a=node.closest<HTMLElement>("a[data-book-path]");
    if(a)event.preventDefault();
    if(!reflow)return;
    if(await foldout.openTarget(node))return;
    if(!a)return;
    const target=a.dataset.bookPath,anchor=a.dataset.bookAnchor;
    let n=reflow.paths.indexOf(target || "");
    if(n<0)return;
    if(anchor && book.format!=="epub"){
      for (let i=0;i<titles.length;i++){
        const p=await reflow.load(i);
        const template=document.createElement("template");template.innerHTML=p.html;
        const hit=Array.from(template.content.querySelectorAll<HTMLElement>("[data-reader-anchor]")).some(el=>el.dataset.readerAnchor===anchor);
        p.release();if(hit){n=i;break;}
      }
    }
    go({section:n,fraction:0,anchor});
  };
  const editMark=(node:HTMLElement,keyboard:boolean,x?:number,y?:number)=>{
    if(areaMode || !article.current)return false;
    const direct=node.closest<HTMLElement>("[data-mark-ids]");
    if(!direct || !article.current.contains(direct))return false;
    const ids=new Set<string>(JSON.parse(direct.dataset.markIds!));
    if(x!==undefined && y!==undefined){
      for(const element of document.elementsFromPoint(x,y)){
        const hit=element.closest<HTMLElement>("[data-mark-ids]");
        if(hit && article.current.contains(hit))for(const id of JSON.parse(hit.dataset.markIds!))ids.add(id);
      }
    }
    setChoice(null);
    openTools([...ids],null,direct.getBoundingClientRect(),keyboard);return true;
  };
  const toolsMarks=tools?.section===section?marks.filter(m=>tools.ids.includes(m.id)):[];
  const exactSelection=tools?.range && toolsMarks.some(m=>{const p=parsePlace(m.location);return p.start===tools.range!.start && p.end===tools.range!.end;});

  return <main className="book-reader" aria-label="Book reader" data-testid="book-reader"
    onKeyDown={e=>{
      const node=e.target as HTMLElement;
      if(e.defaultPrevented)return;
      if((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase()==="f" && !node.closest("#reader-navigation")){
        e.preventDefault();setTools(null);setPanel(null);setSearchOpen(true);
        requestAnimationFrame(()=>layoutRef.current?.querySelector<HTMLInputElement>(".book-search input, [data-testid='book-search-input']")?.focus());return;
      }
      if(e.key==="Escape" && searchOpen){e.preventDefault();setSearchOpen(false);searchButton.current?.focus();return;}
      if((e.key==="Enter" || e.key===" ") && node.matches("img[data-foldout-figure]")){
        e.preventDefault();void foldout.openTarget(node).catch(err=>setFeedback(message(err)));return;
      }
      if(e.key==="Escape" && foldout.reference && !panel){e.preventDefault();foldout.close();viewport.current?.focus();return;}
      if(e.key==="Escape" && panel && !node.closest(".reader-password")){e.preventDefault();e.stopPropagation();closePanel();return;}
      if(node.closest("input,.app-select,textarea"))return;
      if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s" && !e.shiftKey && !e.altKey){
        e.preventDefault();e.stopPropagation();if(!e.repeat)bookmark(false);return;
      }
      if(e.ctrlKey || e.metaKey || e.altKey)return;
      if((e.key==="Enter" || e.key===" ") && editMark(node,true)){e.preventDefault();return;}
      if(e.key==="Escape" && tools){
        e.preventDefault();e.stopPropagation();window.getSelection()?.removeAllRanges();closeTools(true);return;
      }
      if(!e.shiftKey && !tools && viewport.current?.contains(node)){
        if(e.key==="ArrowRight" || (edition.paged && e.key==="PageDown")){e.preventDefault();turnPage(1);}
        if(e.key==="ArrowLeft" || (edition.paged && e.key==="PageUp")){e.preventDefault();turnPage(-1);}
      }
      if(e.key==="Escape"){if(areaMode){setAreaMode(false);setArea(null);}else void close();}
    }}>
    <header className="reader-header">
      <button className="reader-back" type="button" data-testid="reader-close" onClick={()=>void close()} disabled={closing}><ArrowLeft size={16}/><span>Bookshelf</span></button>
      <div className="reader-identity">{panel && titles.length
        ? <strong>{isPdf ? "Page" : "Section"} {section + 1} of {titles.length}</strong>
        : <><strong>{book.title}</strong><span>{book.author || book.format.toUpperCase()}</span></>}</div>
      <div className="reader-tools">
        <button type="button" data-testid="reader-contents" aria-expanded={!!panel} aria-controls="reader-navigation" onClick={e=>openPanel("contents",e.currentTarget)} title="Open book navigation" aria-label="Contents"><List size={16}/><span>Contents</span></button>
        <button type="button" ref={searchButton} data-testid="reader-search" aria-label="Search this book" title="Search this book (Ctrl+F)" aria-expanded={searchOpen}
          onClick={()=>{setTools(null);setPanel(null);setSearchOpen(open=>!open);}}><Search size={16}/></button>
        <NarrationControls bookId={book.id} section={section} sections={titles.length} sectionTitle={titles[section] || ""}
          isPdf={isPdf} pageReady={!!currentPage && !failure} pageError={failure} article={article} viewport={viewport}
          onSection={index=>go({section:index,fraction:0})}/>
        {isPdf && <button type="button" data-testid="reader-pin-page" aria-label="Pin this page as a foldout" title="Pin this page as a foldout"
          disabled={!currentPage?.pdf} onClick={()=>foldout.pinPage()}><PanelRightOpen size={16}/></button>}
        <button type="button" data-testid="reader-highlight" disabled={!choice||markBusy||marksStatus!=="ready"} onMouseDown={e=>e.preventDefault()} onClick={()=>addHighlight()} title="Highlight selected text" aria-label="Highlight selected text"><Highlighter size={16}/></button>
        <button type="button" data-testid="reader-send-sidekick" disabled={!choice} onMouseDown={e=>e.preventDefault()} onClick={()=>{if(choice){sendToSidekick(choice.quote);window.getSelection()?.removeAllRanges();}}} title="Send selected text to the Sidekick" aria-label="Send selection to the Sidekick"><SendHorizontal size={16}/></button>
        {isPdf && <button type="button" aria-pressed={areaMode} data-testid="reader-area" disabled={!currentPage||markBusy} onClick={()=>{setAreaMode(!areaMode);setArea(null);setFeedback(areaMode?"":"Drag across the page to highlight an area.");}} title="Highlight a page area" aria-label="Highlight a page area"><Scan size={16}/></button>}
        <button type="button" data-testid="reader-marks" aria-expanded={panel==="bookmarks"} aria-controls="reader-navigation" onClick={e=>openPanel("bookmarks",e.currentTarget)} title="View bookmarks" aria-label="Bookmarks"><BookMarked size={16}/><span>Bookmarks</span>{bookmarks.length>0&&<small className="reader-saved-count">{bookmarks.length}</small>}</button>
        {isEpub && <EditionSettings settings={edition.settings} onChange={changeEdition}/>}
      </div>
    </header>
    <div className="reader-layout" ref={layoutRef}>
      {searchOpen && <BookSearch book={book} titles={titles} reflow={reflow}
        onJump={place=>{setSearchOpen(false);go(place,undefined,true);requestAnimationFrame(()=>viewport.current?.focus({preventScroll:true}));}}
        onClose={()=>{setSearchOpen(false);searchButton.current?.focus();}}
        onRecognized={index=>{if(sectionRef.current===index){go(here());setOcrRevision(value=>value+1);}}}/>}
      {panel && <BookNavigation panel={panel} book={book} titles={titles} section={section}
        bookmarks={bookmarks} highlights={highlights} currentId={currentBookmark?.id} status={marksStatus}
        error={marksError} busy={markBusy} color={color} removed={removedMark}
        onPanelChange={setPanel} onClose={()=>closePanel()} onChapter={n=>{flip(n);closePanel(true);}}
        onJump={jumpMark} onRemove={mark=>void del(mark.id)} onRetry={()=>void loadMarks()}
        onUndo={undoRemoval} onColor={setColor}/>}
      <div className={"reader-scroll scroller"+(isEpub?" edition-epub":"")+(edition.paged?" is-printed":"")} style={edition.style} ref={viewport} tabIndex={0} aria-label="Reading area" onScroll={()=>{
        if(!edition.paged && !restoring.current && currentPage && applied.current?.serial===request.serial && article.current && viewport.current){
          const pin=pinnedHere.current;
          if(pin && Math.abs(pin.top-viewport.current.scrollTop)>1)pinnedHere.current=null;
          setTools(null);track(visiblePlace(viewport.current,article.current,section));
        }
      }}>
      {currentPage && !failure && <BookmarkRibbon saved={Boolean(currentBookmark)} onToggle={()=>bookmark(true)} disabled={markBusy || marksStatus!=="ready"}/>}
      {failure?<div className="reader-empty" role="alert"><p>{failure}</p>
        {locked?<form className="reader-password" onSubmit={e=>{
          e.preventDefault();if(!password)return;submittedPassword.current=password;setPassword("");setRetry(r=>r+1);
        }}><label>Password<input type="password" autoComplete="off" autoFocus value={password} onChange={e=>setPassword(e.target.value)} /></label>
          <button type="submit" disabled={!password}>Unlock PDF</button>
        </form>:<button onClick={()=>setRetry(r=>r+1)}>Try again</button>}
      </div>:!currentPage?<div className="reader-empty" role="status">Opening {isPdf?"page":"text"}…</div>:
        <div className={"reader-page-wrap"+(isPdf?" is-pdf":"")} style={isPdf?{width:"min("+zoom*100+"%, "+zoom*840+"px)",minWidth:0}:undefined}>
          <div className="reader-page-inner">
          <article key={section} ref={article} data-edition={edition.paged?"print":undefined} data-testid="reader-content" aria-label={titles[section]}
            className={(isPdf?"reader-pdf":"reader-prose")+(areaMode?" reader-area-mode":"")}
            style={isPdf?undefined:{fontSize:fontPixels+"px"}}
            onClick={e=>{
              if(areaMode || (article.current && selectedText(article.current))){e.preventDefault();return;}
              if(editMark(e.target as HTMLElement,false,e.clientX,e.clientY)){e.preventDefault();return;}
              void follow(e).catch(err=>setFeedback(message(err)));
            }}
            onPointerDown={e=>{if(!areaMode)return;e.preventDefault();gesture.current=point(e);e.currentTarget.setPointerCapture(e.pointerId);setArea(null);}}
            onPointerMove={e=>{if(areaMode&&gesture.current)setArea(rectAt(gesture.current,point(e)));}}
            onPointerCancel={()=>{gesture.current=null;setArea(null);}}
            onPointerUp={e=>{
              if(!areaMode||!gesture.current)return;
              const rect=rectAt(gesture.current,point(e));gesture.current=null;setArea(null);
              if(rect[2]>.004 && rect[3]>.004){setAreaMode(false);void add("highlight",{...here(),rect});}
            }} />
          {area&&<div className="reader-area-preview" style={{position:"absolute",pointerEvents:"none",left:area[0]*100+"%",top:area[1]*100+"%",width:area[2]*100+"%",height:area[3]*100+"%"}}/>}
          </div>
        </div>}
      </div>
      <FoldoutPanel foldout={foldout}/>
      {currentPage && !failure && !searchOpen && !panel && !areaMode && !foldout.reference &&
        <BookEdge book={book} titles={titles} section={section} reflow={reflow} getPlace={here} onJump={go}
          printed={edition.paged && article.current ? {pageCount:edition.spread.pages,currentPage:edition.spread.index*edition.spread.columns,
            getPage:index=>printedLeaf(article.current!,section,index)} : undefined}/>}
      {tools && tools.section===section && (tools.range || toolsMarks.length>0) && <div ref={toolbarRef}
        className="reader-mark-tools" data-testid="reader-mark-tools" role="dialog" aria-label={tools.range?"Selected passage":"Edit highlight"}
        style={{left:tools.left,top:tools.top,maxHeight:"calc(100% - "+(tools.top+8)+"px)"}} onMouseDown={e=>e.preventDefault()}>
        <div className="reader-mark-tools-head"><strong>{tools.range?"Selected passage":toolsMarks.length>1?"Overlapping highlights":"Highlight"}</strong>
          <button type="button" aria-label="Close passage tools" onClick={()=>closeTools(true)}><X size={14}/></button></div>
        {tools.range && <div className="reader-mark-action"><button type="button" data-testid="reader-selection-listen"
          onClick={()=>{readFromSelection(article.current);closeTools(false);}}><Headphones size={14}/>Read from here</button></div>}
        {tools.range && !exactSelection && <div className="reader-mark-action"><button type="button" disabled={markBusy||marksStatus!=="ready"} data-testid="reader-selection-highlight" onClick={()=>addHighlight(tools.range!)}><Highlighter size={14}/> Highlight selection</button></div>}
        {toolsMarks.map(m=><div key={m.id} className="reader-mark-action"><button type="button" data-testid={"reader-unhighlight-"+m.id}
          aria-label={"Remove highlight: "+(m.quote || "page area, "+m.label)} disabled={markBusy || marksStatus!=="ready"} onClick={()=>void del(m.id,true)}>
          <Trash2 size={14}/><span>Remove highlight</span>{toolsMarks.length>1&&<small><i data-color={m.color}/> {excerpt(m.quote || "Page area",45)}</small>}
        </button></div>)}
      </div>}
    </div>
    <footer className="reader-footer">
      <div className="reader-pager">
        <button type="button" data-testid="reader-prev" aria-label={edition.paged?"Previous pages":"Previous section"} disabled={!canPrevious} onClick={()=>turnPage(-1)}><ChevronLeft size={17}/></button>
        <span>{edition.paged && currentPage ? `${firstLeaf===lastLeaf?"Page":"Pages"} ${firstLeaf}${firstLeaf===lastLeaf?"":"–"+lastLeaf} of ${edition.spread.pages} · Section ${section+1}` : `${isPdf?"Page":"Section"} ${titles.length?section+1:"–"} of ${titles.length||"–"}`}</span>
        <button type="button" data-testid="reader-next" aria-label={edition.paged?"Next pages":"Next section"} disabled={!canNext} onClick={()=>turnPage(1)}><ChevronRight size={17}/></button>
      </div>
      <div className="reader-feedback"><span role="status" aria-live="polite">{feedback}</span>
        {markRetry&&<button type="button" data-testid="reader-retry-mark" disabled={markBusy||closing} onClick={()=>void changeMark(markRetry.operation,markRetry.failureMessage)}>Retry</button>}
        {!feedback&&<span>{percent}% read</span>}</div>
      {currentPage && section===titles.length-1 && percent<100 && <button type="button" className="reader-finish" onClick={()=>{
        progress.current=1;track(here(),true);setFeedback("Finished reading.");
      }}>Mark finished</button>}
      <div className="reader-zoom">
        <button type="button" aria-label={isPdf?"Zoom out":"Decrease font size"} disabled={isEpub?fontPixels<=13:zoom<=0.7} onClick={()=>adjustZoom(-.1)}><Minus size={14}/></button>
        <span>{isPdf?Math.round(zoom*100)+"%":fontPixels+" px"}</span>
        <button type="button" aria-label={isPdf?"Zoom in":"Increase font size"} disabled={isEpub?fontPixels>=36:zoom>=2} onClick={()=>adjustZoom(.1)}><Plus size={14}/></button>
      </div>
    </footer>
  </main>;
}
