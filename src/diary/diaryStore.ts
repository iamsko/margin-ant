import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { DiaryFont } from "./diaryFonts";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { useDocumentSaveShortcut } from "../components/useDocumentSaveShortcut";

export interface DiaryStroke {id:string; color:string; width:number; points:{x:number;y:number}[]}
export interface DiaryImage {id:string; src:string; label:string; x:number; y:number; width:number; height:number}
export interface DiaryPage {font?:DiaryFont; date:string; text:string; strokes:DiaryStroke[]; images:DiaryImage[]}
export interface DiaryDocument {version:1; pages:[DiaryPage,DiaryPage]}
interface Record {revision:number; document:DiaryDocument}
type Status="loading"|"dirty"|"saving"|"saved"|"error";
const conflictMessage="This sketchbook spread changed in another window. Reload the saved spread to continue.";

export function emptyDiary(date=""):DiaryDocument {
  const page=():DiaryPage=>({date,text:"",strokes:[],images:[]});
  return {version:1,pages:[page(),page()]};
}
interface SketchRecord extends Record {index:number;count:number}
interface BrowserBook {index:number; count:number; legacy:string[]}
type Destination = number | "current" | "append";
const shelfKey="folio.sketchbook.v1";
const spreadKey=(index:number)=>shelfKey+"."+index;
function exclusive<T>(action:()=>T):Promise<T> {
  return navigator.locks ? navigator.locks.request(shelfKey,action) : Promise.resolve().then(action);
}
function browserBook():BrowserBook {
  const saved=localStorage.getItem(shelfKey);
  if(saved)return JSON.parse(saved) as BrowserBook;
  const legacy=Object.keys(localStorage).filter(k=>/^folio\.diary\.v1\.\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  const book={index:0,count:Math.max(1,legacy.length),legacy};
  localStorage.setItem(shelfKey,JSON.stringify(book));
  return book;
}
function browserRecord(index:number,book:BrowserBook):SketchRecord {
  if(!Number.isSafeInteger(index)||index<0||index>=book.count)throw Error("This sketchbook spread does not exist.");
  const raw=localStorage.getItem(spreadKey(index)) ?? (book.legacy[index] ? localStorage.getItem(book.legacy[index]) : null);
  const record:Record=raw ? JSON.parse(raw) : {revision:0,document:emptyDiary()};
  if(record.document?.version!==1 || record.document.pages?.length!==2 || !Number.isInteger(record.revision)){
    throw Error("Could not read the saved sketchbook spread.");
  }
  return {...record,index,count:book.count};
}
async function openRecord(target:Destination,preview=false):Promise<SketchRecord> {
  if(isTauri()){
    if(target==="append")return invoke("append_sketch_spread");
    return invoke(preview?"read_sketch_spread":"open_sketch_spread",{index:target==="current"?null:target});
  }
  return exclusive(()=>{
    const book=browserBook();
    const index=target==="current" ? book.index : target==="append" ? book.count : target;
    if(!preview && index===book.count)book.count++;
    const result=browserRecord(index,book);
    if(!preview && book.index!==index){
      book.index=index;localStorage.setItem(shelfKey,JSON.stringify(book));
    }
    return result;
  });
}
export async function readSpread(index:number):Promise<DiaryDocument> {
  return (await openRecord(index,true)).document;
}
async function writeRecord(index:number,revision:number,document:DiaryDocument):Promise<number> {
  if(isTauri())return invoke<number>("save_sketch_spread",{index,revision,document});
  return exclusive(()=>{
    if(browserRecord(index,browserBook()).revision!==revision)throw new Error(conflictMessage);
    localStorage.setItem(spreadKey(index),JSON.stringify({revision:revision+1,document}));
    return revision+1;
  });
}

export function useSketchbook() {
  const [index,setIndex]=useState(0);
  const [count,setCount]=useState(1);
  const [document,setDocument]=useState(()=>emptyDiary());
  const [status,setStatus]=useState<Status>("loading");
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  const [conflict,setConflict]=useState(false);
  const state=useRef({index:0,count:1,document,revision:0,ready:false,dirty:false,conflict:false});
  const mounted=useRef(false);
  const hasLoaded=useRef(false);
  const failedLoad=useRef<Destination|null>(null);
  const generation=useRef(0);
  const navigation=useRef<Promise<boolean>|null>(null);
  const timer=useRef(0);
  const flight=useRef<Promise<boolean>|null>(null);
  const flush=useCallback(():Promise<boolean>=>{
    window.clearTimeout(timer.current);
    if(flight.current)return flight.current;
    const record=state.current;
    if(!record.dirty)return Promise.resolve(true);
    if(record.conflict)return Promise.resolve(false);
    const save=async()=>{
      if(mounted.current)setStatus("saving");
      try {
        while(record.dirty){
          const snapshot=record.document;
          record.revision=await writeRecord(record.index,record.revision,snapshot);
          record.dirty=record.document!==snapshot;
        }
        if(mounted.current){setStatus("saved");setError("");}
        return true;
      } catch(cause) {
        const message=cause instanceof Error?cause.message:String(cause);
        record.conflict=message.includes("changed in another window");
        if(mounted.current){setStatus("error");setConflict(record.conflict);setError(message);}
        return false;
      }
    };
    flight.current=save().finally(()=>{flight.current=null;});
    return flight.current;
  },[]);
  const load=useCallback(async(target:Destination,discard:boolean)=>{
    const ticket=++generation.current;
    const previous=state.current;
    if(!discard && !(await flush()))return false;
    if(discard && flight.current)await flight.current;
    if(ticket!==generation.current || !mounted.current)return false;
    previous.ready=false;setLoaded(false);setStatus("loading");
    try {
      const next=await openRecord(target);
      if(ticket!==generation.current || !mounted.current)return false;
      state.current={...next,ready:true,dirty:false,conflict:false};
      hasLoaded.current=true;failedLoad.current=null;
      setIndex(next.index);setCount(next.count);setDocument(next.document);setLoaded(true);
      setStatus("saved");setError("");setConflict(false);
      return true;
    } catch(cause){
      if(ticket===generation.current && mounted.current){
        const message=cause instanceof Error?cause.message:String(cause);
        // A failed navigation keeps the previous successfully loaded spread available.
        previous.ready=hasLoaded.current;
        failedLoad.current=target;
        setLoaded(previous.ready);setError(message);setStatus("error");
      }
      return false;
    }
  },[flush]);
  const navigate=useCallback((target:Destination,discard=false)=>{
    if(navigation.current)return Promise.resolve(false);
    navigation.current=load(target,discard).finally(()=>{navigation.current=null;});
    return navigation.current;
  },[load]);
  const appendSpread=useCallback(()=>navigate("append"),[navigate]);
  const changeSpread=useCallback((destination:number)=>{
    const current=state.current;
    if(!Number.isSafeInteger(destination)||destination<0||destination>current.count)return Promise.resolve(false);
    if(destination===current.index && current.ready)return Promise.resolve(true);
    return navigate(destination);
  },[navigate]);
  const reload=useCallback(()=>navigate(state.current.index,true),[navigate]);
  const retry=useCallback(()=>failedLoad.current!==null ? navigate(failedLoad.current) : flush(),[navigate,flush]);
  const update=useCallback((update:DiaryDocument | ((previous:DiaryDocument)=>DiaryDocument))=>{
    const record=state.current;
    if(!record.ready)return;
    const next=typeof update==="function"?update(record.document):update;
    if(next===record.document)return;
    record.document=next;record.dirty=true;setDocument(next);
    if(record.conflict)return;
    setStatus("dirty");
    window.clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>void flush(),300);
  },[flush]);
  useEffect(()=>{
    mounted.current=true;
    void load("current",false);
    return ()=>{
      mounted.current=false;++generation.current;
      void flush();
    };
  },[load,flush]);
  useWindowCloseSave(flush);
  useDocumentSaveShortcut(flush,loaded);
  return {index,count,document,update,changeSpread,appendSpread,flush,status,error,loaded,conflict,reload,retry};
}
