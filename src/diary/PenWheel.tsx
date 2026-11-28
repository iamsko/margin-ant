import { useEffect, useRef, type CSSProperties } from "react";
import { ImagePlus, MousePointer2, Type, X } from "lucide-react";

export const sketchPens = [
  {name:"Blue",color:"#244a8a"}, {name:"Violet",color:"#68428b"}, {name:"Black",color:"#282725"},
];
type Tool = "select"|"type"|"pen";
interface Props {
  point:{x:number;y:number}; color:string; width:number;
  onColor:(color:string)=>void; onWidth:(width:number)=>void; onTool:(tool:Tool)=>void;
  onPhoto:()=>void; onClose:()=>void;
}
export function PenWheel({point,color,width,onColor,onWidth,onTool,onPhoto,onClose}:Props){
  const panel=useRef<HTMLDivElement>(null);
  const previous=useRef(document.activeElement);
  useEffect(()=>{
    panel.current?.focus({preventScroll:true});
    const outside=(e:PointerEvent)=>{if(!panel.current?.contains(e.target as Node))onClose();};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();onClose();(previous.current as HTMLElement)?.focus?.({preventScroll:true});}};
    document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",key);
    return ()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",key);};
  },[onClose]);
  const r=105;
  const x=Math.max(r+6,Math.min(innerWidth-r-6,point.x)),y=Math.max(r+6,Math.min(innerHeight-r-6,point.y));
  return <div ref={panel} role="dialog" aria-label="Paper tools" className="sketch-wheel" tabIndex={-1}
    style={{left:x,top:y,"--sw-ink":color} as CSSProperties}>
    <button type="button" className="sw-close" onClick={onClose} aria-label="Close paper tools"><X size={14}/></button>
    <div className="sw-colors">{sketchPens.map(p=><button type="button" key={p.name} title={p.name+" pen"} aria-label={p.name+" pen"} aria-pressed={color===p.color}
      style={{"--sw-color":p.color} as CSSProperties} onClick={()=>{onColor(p.color);onTool("pen");}}/>)}
      <label title="Custom ink"><input type="color" aria-label="Custom sketchbook ink" value={color} onChange={e=>{onColor(e.target.value);onTool("pen");}}/></label></div>
    <label className="sw-size"><span>Pen size <output>{width} px</output></span><input type="range" min="1" max="18" step=".5"
      aria-label="Pen size" value={width} onChange={e=>{onWidth(Number(e.target.value));onTool("pen");}}/></label>
    <div className="sw-actions">{([{name:"Type",icon:Type,go:()=>onTool("type")},{name:"Arrange",icon:MousePointer2,go:()=>onTool("select")},{name:"Photo",icon:ImagePlus,go:onPhoto}]).map(({name,icon:Icon,go})=>
      <button key={name} type="button" onClick={()=>{go();onClose();}}><Icon size={15}/>{name}</button>)}</div>
  </div>;
}
