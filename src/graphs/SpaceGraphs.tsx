import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Loader2 } from "lucide-react";
import { useDocumentSaveShortcut } from "../components/useDocumentSaveShortcut";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { GraphCanvas, type GraphDocument } from "./GraphCanvas";
import { createGraph, getGraph, saveGraph, type GraphRecord } from "./graphApi";
import "./spaceGraphs.css";

const failureText = (error: unknown) => error instanceof Error ? error.message : String(error);

type SaveState = "saved" | "saving" | "error" | "conflict";
type Draft = Pick<GraphRecord, "title" | "document">;

interface EditorProps {
  initial: GraphRecord;
  folderName: string;
  returnLabel?: string;
  onBack: () => void;
  onReplace: (graph: GraphRecord) => void;
}
export function GraphEditor({initial,folderName,returnLabel="Back to notes",onBack,onReplace}: EditorProps) {
  const [draft, setDraft] = useState<Draft>({title:initial.title,document:initial.document});
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [generation, setGeneration] = useState(0);
  const recoveryLock = useRef(false);
  const saved = useRef(initial);
  const current = useRef(draft);
  const dirty = useRef(false);
  const conflict = useRef(false);
  const timer = useRef(0);
  const flight = useRef<Promise<boolean> | null>(null);

  // Serialize writes so a slow save cannot replace a more recent edit.
  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (flight.current) return flight.current;
    if (conflict.current || recoveryLock.current) return Promise.resolve(false);
    if (!dirty.current) return Promise.resolve(true);
    setSaveState("saving");
    const write = async () => {
      try {
        while (dirty.current) {
          const snapshot = current.current;
          const record = await saveGraph(saved.current.id, saved.current.revision, snapshot.title.trim() || "Untitled graph", snapshot.document);
          saved.current = record;
          dirty.current = snapshot !== current.current;
        }
        setSaveState("saved"); setError("");
        return true;
      } catch (failure) {
        const message = failureText(failure);
        conflict.current = message.toLowerCase().includes("changed in another window");
        setSaveState(conflict.current ? "conflict" : "error"); setError(message);
        return false;
      }
    };
    flight.current = write().finally(()=>{flight.current=null;});
    return flight.current;
  }, []);

  function change(patch: Partial<Draft>) {
    const next = {...current.current,...patch};
    current.current = next; dirty.current = true; setDraft(next);
    if (conflict.current) return;
    setSaveState("saving"); window.clearTimeout(timer.current);
    timer.current = window.setTimeout(()=>void flush(),350);
  }
  useDocumentSaveShortcut(flush, true);
  useWindowCloseSave(() => flush());
  useEffect(()=>()=>{window.clearTimeout(timer.current);void flush();},[flush]);

  async function recover(keepCopy:boolean) {
    if (recoveryLock.current || flight.current) return;
    recoveryLock.current=true;setRecovering(true);
    try {
      if (keepCopy) {
        const title = (current.current.title.trim() || "Untitled graph")+" (copy)";
        const record=await createGraph(initial.folderId,title,current.current.document);
        dirty.current=false;onReplace(record);
      } else {
        const record=await getGraph(initial.id);
        const replacement={title:record.title,document:record.document};
        saved.current=record;current.current=replacement;dirty.current=false;conflict.current=false;
        setDraft(replacement);setError("");setSaveState("saved");setGeneration(n=>n+1);
      }
    } catch (failure) { setError(failureText(failure)); }
    finally { recoveryLock.current=false;setRecovering(false); }
  }
  const saveLabel=saveState==="saved"?"Saved":saveState==="saving"?"Saving…":"Unsaved changes";
  return <main className="gs-editor" aria-label="Graph editor">
    <header className="gs-editor-bar">
      <button className="gs-back" type="button" disabled={recovering} onClick={async()=>{if(await flush())onBack();}} aria-label={returnLabel}><ArrowLeft size={16}/><span>{returnLabel}</span></button>
      <div className="gs-editor-title"><span title={folderName}>{folderName}</span><input aria-label="Graph title" value={draft.title} disabled={recovering}
        onFocus={e=>{if(e.currentTarget.value==="Untitled graph")e.currentTarget.select();}}
        onChange={e=>change({title:e.target.value})} onBlur={()=>{const title=current.current.title.trim()||"Untitled graph";if(title!==current.current.title)change({title});void flush();}}
        onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></div>
      <span className="gs-save-status" role="status">{saveState==="saved"?<Check size={15}/>:saveState==="saving"?<Loader2 size={14}/>:null}{saveLabel}</span>
    </header>
    {error && <div className="gs-message" role="alert"><span>{error}</span>
      <button disabled={recovering} type="button" onClick={()=>void recover(true)}>Save a copy</button>
      {saveState==="conflict"?<button disabled={recovering} type="button" onClick={()=>void recover(false)}>Use saved version</button>:<button type="button" disabled={recovering} onClick={()=>void flush()}>Retry save</button>}
      <button type="button" disabled={recovering} onClick={()=>setConfirmDiscard(true)}>Leave without saving</button>
    </div>}
    <ConfirmDialog open={confirmDiscard} title="Leave without saving?" description="The latest edits to this graph will be discarded." confirmLabel="Discard edits"
      onCancel={()=>setConfirmDiscard(false)} onConfirm={()=>{dirty.current=false;onBack();}}/>
    <div className="gs-board-frame" inert={recovering}><GraphCanvas key={generation} value={draft.document} onChange={(document:GraphDocument)=>change({document})}/></div>
  </main>;
}
