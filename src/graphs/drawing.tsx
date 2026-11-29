import { AppSelect } from "../components/AppSelect";
import { useRef, useEffect, useState, memo } from "react";
import { Pencil, PenTool, Highlighter } from "lucide-react";
import "./drawingStyles.css";

type Point = {x:number; y:number};
export type Brush = "pen" | "pencil" | "marker";
export type Ink = {brush:Brush; color:string; thickness:number};
export type Drawing = Point & Ink & {id:string; points:Point[]};
const brushes = {
  pen:{name:"Pen", icon:PenTool, size:3},
  pencil:{name:"Pencil", icon:Pencil, size:1.5},
  marker:{name:"Marker", icon:Highlighter, size:12},
};
const slots=["Black","Red","Green"];
const paletteKey="folio.graph.ink-palette.v1";
type Palette={colors:string[];active:number};
function readPalette():Palette {
  const fallback={colors:["#282925","#b63d35","#24754d"],active:0};
  try {
    const saved=JSON.parse(localStorage.getItem(paletteKey)||"null") as Palette|null;
    if(saved && Array.isArray(saved.colors) && saved.colors.length===3 && saved.colors.every(c=>typeof c==="string" && /^#[\da-f]{6}$/i.test(c))
        && Number.isInteger(saved.active) && saved.active>=0 && saved.active<3)return saved;
  } catch { /* Palette settings are optional in temporary windows. */ }
  return fallback;
}
export function initialInk():Ink {
  const palette=readPalette();
  return {brush:"pen",color:palette.colors[palette.active],thickness:3};
}

// Store world-space samples relative to the first point so moving a stroke only changes its origin.
export function appendSample(points:Point[], p:Point, zoom:number, last=false) {
  const previous=points[points.length-1];
  if(previous && Math.hypot(previous.x-p.x,previous.y-p.y)<(last ? .1 : .8)/zoom)return;
  points.push({x:Math.round(p.x*100)/100,y:Math.round(p.y*100)/100});
}
export function strokePath(points:Point[]) {
  if (!points.length)return "";
  const start=points[0];
  if(points.length===1)return `M ${start.x} ${start.y} l .001 0`;
  const parts=[`M ${start.x} ${start.y}`];
  for(let i=1;i<points.length-1;i++){
    const p=points[i], q=points[i+1];
    parts.push(`Q ${p.x} ${p.y} ${(p.x+q.x)/2} ${(p.y+q.y)/2}`);
  }
  const end=points[points.length-1];
  parts.push(`L ${end.x} ${end.y}`);
  return parts.join(" ");
}
export function strokeBounds(stroke:Drawing){
  let left=0,right=0,top=0,bottom=0;
  for(const p of stroke.points){
    left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
  }
  const pad=stroke.thickness/2;
  return {x:stroke.x+left-pad,y:stroke.y+top-pad,width:right-left+2*pad,height:bottom-top+2*pad};
}
export const InkStroke=memo(function InkStroke({stroke,selected,zoom,onFocus}:{
  stroke:Drawing;selected:boolean;zoom:number;onFocus:(id:string)=>void;
}){
  const d=strokePath(stroke.points);
  return <g transform={`translate(${stroke.x} ${stroke.y})`} data-ink-id={stroke.id} data-selected={selected}
    role="button" tabIndex={0} aria-label={`${brushes[stroke.brush].name} stroke`} onFocus={()=>onFocus(stroke.id)}>
    <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(stroke.thickness+4,14/zoom)} strokeLinecap="round" pointerEvents="stroke"/>
    {selected&&<path d={d} fill="none" stroke="var(--gc-accent)" strokeOpacity={.34} strokeWidth={stroke.thickness+5/zoom} strokeLinecap="round" pointerEvents="none"/>}
    <g opacity={stroke.brush==="marker" ? .43 : 1} pointerEvents="none" strokeLinejoin="round" fill="none">
      <path className="gc-dark-ink-rim" d={d} strokeWidth={stroke.thickness+1.4/zoom} strokeLinecap={stroke.brush==="marker"?"square":"round"}/>
      <path d={d} stroke={stroke.color} strokeWidth={stroke.thickness} strokeLinecap={stroke.brush==="marker"?"square":"round"}
        opacity={stroke.brush==="pencil"?.49:1}/>
      {stroke.brush==="pencil"&&<path d={d} stroke={stroke.color} strokeWidth={Math.max(.5,stroke.thickness*.7)}
        strokeDasharray=".5 1.5 2 .8" strokeLinecap="round" opacity={.68}/>}
    </g>
  </g>;
});
export function DrawingInspector({ink,onChange}:{ink:Ink;onChange:(ink:Ink,preset?:boolean)=>void}){
  const color=useRef<HTMLInputElement>(null);
  const [palette,setPalette]=useState(readPalette);
  function applyPalette(next:Palette) {
    setPalette(next);
    try {localStorage.setItem(paletteKey,JSON.stringify(next));} catch { /* Keep it usable for this session. */ }
    onChange({...ink,color:next.colors[next.active]},true);
  }
  const commit=useRef<(value:string)=>void>(()=>{});
  commit.current=value=>applyPalette({...palette,colors:palette.colors.map((c,i)=>i===palette.active?value:c)});
  useEffect(()=>{
    const input=color.current;
    if(!input)return;
    const finish=()=>commit.current(input.value);
    input.addEventListener("change",finish);
    return ()=>input.removeEventListener("change",finish);
  },[]);
  useEffect(()=>{if(color.current)color.current.value=ink.color;},[ink.color]);
  return <>
    <fieldset><legend>Instrument</legend><div className="gc-brushes">{(Object.keys(brushes) as Brush[]).map(id=>{
      const b=brushes[id], Icon=b.icon;
      return <button type="button" key={id} aria-pressed={ink.brush===id} onClick={()=>onChange({...ink,brush:id,thickness:b.size})}><Icon size={17}/>{b.name}</button>;
    })}</div></fieldset>
    <fieldset><legend>Ink color</legend><div className="gc-ink-colors">{slots.map((name,i)=><button type="button" key={name}
      aria-pressed={palette.active===i} aria-label={name+" ink"} title={name+" slot · "+palette.colors[i]} onClick={()=>applyPalette({...palette,active:i})}>
      <i style={{background:palette.colors[i]}}/></button>)}</div>
      <label className="gc-edit-ink">Edit {slots[palette.active].toLowerCase()} slot<input aria-label="Custom ink color" type="color" ref={color}/></label>
    </fieldset>
    <label>Thickness<AppSelect aria-label="Drawing thickness" value={ink.thickness} onChange={e=>onChange({...ink,thickness:Number(e.target.value)})}>
      {[1,1.5,2,3,4,6,8,12,16,24,32,48].map(n=><option key={n} value={n}>{n} px</option>)}</AppSelect></label>
    <svg className="gc-ink-preview" viewBox="0 0 180 58" aria-label="Ink sample" role="img">
      <path d="M18 39 C42 30 64 9 74 18 S49 52 69 43 S101 12 111 20 S105 37 119 31 S139 21 158 24"
        fill="none" stroke={ink.color} strokeWidth={ink.thickness} strokeLinecap={ink.brush==="marker"?"square":"round"} opacity={ink.brush==="marker"?.43:ink.brush==="pencil"?.74:1}/>
    </svg>
  </>;
}
