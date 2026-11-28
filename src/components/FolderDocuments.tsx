import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, FilePlus2, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import { deleteGraph, listGraphs, renameGraph, type GraphSummary } from "../graphs/graphApi";
import { ConfirmDialog } from "./ConfirmDialog";
import { TextPromptModal } from "./TextPromptModal";
import { formatRelativeTime } from "./timeUtils";

export function NewDocumentMenu({disabled,onNote,onGraph}:{disabled:boolean;onNote:()=>void;onGraph:()=>void}){
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    function outside(event:Event){if(!root.current?.contains(event.target as Node))setOpen(false);}
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside);
    return ()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("focusin",outside);};
  },[open]);
  function choose(action:()=>void){setOpen(false);trigger.current?.focus();action();}
  return <div ref={root} className="folder-document-create" onKeyDown={event=>{
    if(event.key==="Escape"&&open){event.preventDefault();event.stopPropagation();setOpen(false);trigger.current?.focus();}
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){
      event.preventDefault();
      if(!open){setOpen(true);return;}
      const choices=Array.from(root.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      const next=choices.indexOf(document.activeElement as HTMLButtonElement)+(event.key==="ArrowDown"?1:-1);
      choices[(next+choices.length)%choices.length]?.focus();
    }
  }}>
    <button ref={trigger} type="button" className="new-note-btn" disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      aria-label="Create note or graph" onClick={()=>setOpen(current=>!current)}><Plus size={14}/>New<ChevronDown size={12}/></button>
    {open&&<div role="menu" aria-label="New document" className="folder-document-menu">
      <button type="button" role="menuitem" data-testid="create-note-btn" onClick={()=>choose(onNote)}><FilePlus2 size={16}/>New note</button>
      <button type="button" role="menuitem" onClick={()=>choose(onGraph)}><Workflow size={16}/>New graph</button>
    </div>}
  </div>;
}

type Operation={kind:"rename"|"delete";graph:GraphSummary};

export function useFolderGraphs(folderId:string|null,spaceId:string|null,enabled:boolean,foldersKey:string){
  const scope=JSON.stringify([folderId,spaceId,enabled,foldersKey]);
  const [catalog,setCatalog]=useState<{scope:string;graphs:GraphSummary[]}|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [loadError,setLoadError]=useState("");
  const [mutationError,setMutationError]=useState("");
  const [operation,setOperation]=useState<Operation|null>(null);
  const busy=useRef(false);
  useEffect(()=>{
    let active=true;
    setLoadError("");setOperation(null);
    if(enabled)void listGraphs(folderId,spaceId).then(graphs=>{if(active)setCatalog({scope,graphs});})
      .catch(error=>{if(active)setLoadError(String(error));});
    return ()=>{active=false;};
  },[scope,folderId,spaceId,enabled,refresh]);
  async function apply(title?:string){
    if(!operation||busy.current)return;
    const {kind,graph}=operation;
    busy.current=true;setOperation(null);setMutationError("");
    try{
      if(kind==="delete")await deleteGraph(graph.id,graph.revision);
      else if(title)await renameGraph(graph.id,title,graph.revision);
    }catch(error){setMutationError(String(error));}
    finally{busy.current=false;setRefresh(n=>n+1);}
  }
  const error=loadError||mutationError;
  const feedback=<>
    {error&&<div role="alert" className="folder-graph-error">{error}<button type="button" onClick={()=>{setMutationError("");setRefresh(n=>n+1);}}>Refresh</button></div>}
    <TextPromptModal open={operation?.kind==="rename"} title="Rename graph" label="Graph title" initialValue={operation?.graph.title} onClose={()=>setOperation(null)} onSubmit={title=>void apply(title)}/>
    <ConfirmDialog open={operation?.kind==="delete"} title="Delete graph?" description={`“${operation?.graph.title??""}” and its contents will be permanently deleted.`} onCancel={()=>setOperation(null)} onConfirm={()=>void apply()}/>
  </>;
  return {graphs:catalog?.scope===scope?catalog.graphs:[],loading:enabled&&catalog?.scope!==scope&&!loadError,feedback,onAction:(op:Operation)=>{if(!busy.current)setOperation(op);}};
}

export function GraphListRow({graph,breadcrumb,onOpen,onAction}:{graph:GraphSummary;breadcrumb?:string;onOpen:()=>void;onAction:(op:Operation)=>void}){
  return <div className="note-card graph-document-card" data-testid={`graph-item-${graph.id}`}>
    <div className="note-card-top"><button type="button" className="note-card-title graph-document-open" aria-label={`Open graph ${graph.title}`} onClick={onOpen}>
      <Workflow size={15} aria-hidden="true"/><span className="note-card-title-text">{graph.title}</span></button>
      <div className="note-card-actions">
        <button type="button" className="row-action-btn" title="Rename graph" aria-label={`Rename graph ${graph.title}`} onClick={()=>onAction({kind:"rename",graph})}><Pencil size={13}/></button>
        <button type="button" className="row-action-btn is-danger" title="Delete graph" aria-label={`Delete graph ${graph.title}`} onClick={()=>onAction({kind:"delete",graph})}><Trash2 size={13}/></button>
      </div>
    </div>
    <div className="note-card-meta"><span className="note-card-breadcrumb">{breadcrumb||"Graph"}</span><time className="note-card-time" dateTime={graph.updatedAt}>{formatRelativeTime(graph.updatedAt)}</time></div>
  </div>;
}

// Preserve manual note order and search ranking while inserting graphs by their update time.
export function mergeGraphRows<T>(notes:T[],graphs:GraphSummary[],noteTime:(note:T)=>string,renderNote:(note:T)=>ReactNode,renderGraph:(graph:GraphSummary)=>ReactNode){
  const rows:ReactNode[]=[];
  let index=0;
  for(const note of notes){
    while(index<graphs.length&&graphs[index].updatedAt>=noteTime(note))rows.push(renderGraph(graphs[index++]));
    rows.push(renderNote(note));
  }
  for(;index<graphs.length;index++)rows.push(renderGraph(graphs[index]));
  return rows;
}
