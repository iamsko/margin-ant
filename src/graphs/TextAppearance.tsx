import { useEffect, useLayoutEffect, useRef } from "react";
import { RotateCcw } from "lucide-react";

export function TextAppearance({size,color,onSize,onColor,onHistory}:{
  size:number; color?:string; onSize:(size:number,continuing:boolean)=>void;
  onColor:(color?:string)=>void; onHistory:(undo:boolean)=>void;
}) {
  const adjusting=useRef(false);
  const changed=useRef(false);
  const picker=useRef<HTMLInputElement>(null);
  const setColor=useRef(onColor);
  setColor.current=onColor;
  function finish(){ adjusting.current=false;changed.current=false; }
  useLayoutEffect(()=>{
    const input=picker.current;
    if(!input)return;
    const node=input.closest(".gc-canvas")?.querySelector('.gc-node[data-selected="true"]');
    const rgb=node && getComputedStyle(node).color.match(/\d+/g);
    input.value=color || (rgb ? "#"+rgb.slice(0,3).map(c=>Number(c).toString(16).padStart(2,"0")).join("") : "#292c29");
  },[color]);
  useEffect(()=>{
    const input=picker.current;
    if(!input)return;
    const handle=()=>setColor.current(input.value);
    input.addEventListener("change",handle);
    return ()=>input.removeEventListener("change",handle);
  },[]);
  return <fieldset className="gc-text-appearance">
    <legend>Type</legend>
    <label className="gc-type-size">
      <span>Text size</span><output>{size} px</output>
      <input type="range" min={8} max={Math.max(160,size)} step={1} aria-label="Font size" aria-valuetext={size+" pixels"}
        value={size} onPointerDown={()=>{adjusting.current=true;changed.current=false;}}
        onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onBlur={finish}
        onKeyDown={e=>{
          if((e.ctrlKey||e.metaKey)&&["z","y"].includes(e.key.toLowerCase())){
            e.preventDefault();finish();onHistory(e.key.toLowerCase()==="z"&&!e.shiftKey);return;
          }
          if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key))adjusting.current=true;
        }}
        onKeyUp={finish}
        onChange={e=>{
          const n=e.currentTarget.valueAsNumber;
          if(n===size||!Number.isFinite(n))return;
          onSize(n,adjusting.current&&changed.current);changed.current=true;
        }}/>
    </label>
    <div className="gc-type-color">
      <label>Text color<input ref={picker} type="color" aria-label="Text color"/></label>
      <button aria-label="Reset text color" type="button" title="Use theme color" disabled={!color} onClick={()=>onColor(undefined)}><RotateCcw size={14}/></button>
    </div>
  </fieldset>;
}
