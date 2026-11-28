import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Trash2 } from "lucide-react";
import { ModalDialog } from "./ModalDialog";
import "./holdDelete.css";

const duration = 900;
export function HoldDelete({onComplete, disabled=false, testId, label="Hold to Delete"}:
  {onComplete:()=>void;disabled?:boolean;testId?:string;label?:string}) {
  const timer=useRef<number | undefined>(undefined);
  const source=useRef<string|null>(null);
  const [holding,setHolding]=useState(false);
  function cancel(){
    window.clearTimeout(timer.current);
    source.current=null;
    setHolding(false);
  }
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)cancel();};
    window.addEventListener("blur",cancel);
    document.addEventListener("visibilitychange",hidden);
    return ()=>{window.clearTimeout(timer.current);window.removeEventListener("blur",cancel);document.removeEventListener("visibilitychange",hidden);};
  },[]);
  useEffect(()=>{if(disabled)cancel();},[disabled]);
  function begin(input:string){
    if(disabled||source.current!==null)return;
    source.current=input;
    setHolding(true);
    timer.current=window.setTimeout(()=>{setHolding(false);onComplete();},duration);
  }
  return <button className="folio-hold-delete" type="button" disabled={disabled} data-testid={testId}
    data-holding={holding} aria-label={label} onClick={e=>{e.preventDefault();e.stopPropagation();}}
    onPointerDown={e=>{if(e.isPrimary&&e.button===0){e.currentTarget.setPointerCapture(e.pointerId);begin(String(e.pointerId));}}}
    onPointerMove={e=>{if(source.current!==String(e.pointerId))return;const r=e.currentTarget.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)cancel();}}
    onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
    onKeyDown={e=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();e.stopPropagation();if(!e.repeat)begin(e.key);}if(e.key==="Escape")cancel();}}
    onKeyUp={e=>{if(e.key===source.current){e.preventDefault();cancel();}}}
    onContextMenu={e=>e.preventDefault()}>
    <span><Trash2 size={16}/>{label}</span><span className="hold-fill" aria-hidden="true"><Trash2 size={16}/>{label}</span>
  </button>;
}

let pending=false;
export function confirmRemoval(title:string):Promise<boolean>{
  if(pending)return Promise.resolve(false);
  pending=true;
  const host=document.createElement("div");
  document.body.appendChild(host);
  const root=createRoot(host);
  return new Promise(resolve=>{
    let done=false;
    function finish(confirmed:boolean){
      if(done)return;
      done=true;
      root.unmount();host.remove();pending=false;resolve(confirmed);
    }
    root.render(<ModalDialog open title={title} onClose={()=>finish(false)} footer={<>
      <button autoFocus className="btn-secondary" onClick={()=>finish(false)}>Cancel</button>
      <HoldDelete onComplete={()=>finish(true)}/>
    </>}><p className="dialog-description">Press and hold to delete. Release early to cancel.</p></ModalDialog>);
  });
}
