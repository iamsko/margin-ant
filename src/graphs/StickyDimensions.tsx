import { useEffect, useState } from "react";

type Dimensions = {width:number; height:number};

export function DimensionField({name, value, minimum, onChange, objectName="Sticky note"}:{
  name:string; objectName?:string; value:number; minimum:number; onChange:(dimension:number)=>void;
}) {
  const [draft,setDraft]=useState(String(value));
  useEffect(()=>setDraft(String(value)),[value]);
  function apply(){
    const parsed=Number(draft);
    const next=draft.trim()&&Number.isFinite(parsed)?Math.min(4096,Math.max(minimum,Math.round(parsed))):value;
    setDraft(String(next));
    if(next!==value)onChange(next);
  }
  return <label className="gc-dimension">
    <span>{name}</span>
    <span className="gc-dimension-value"><input aria-label={`${objectName} ${name.toLowerCase()}`} type="number" min={minimum} max={4096} step={1} value={draft}
      onChange={event=>setDraft(event.target.value)} onBlur={apply}
      onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();event.currentTarget.blur();}}}/><small>px</small></span>
  </label>;
}

export function StickyDimensions({width,height,onChange}:Dimensions & {onChange:(props:Partial<Dimensions>)=>void}){
  return <div className="gc-dimensions">
    <DimensionField name="Width" value={width} minimum={96} onChange={width=>onChange({width})}/>
    <DimensionField name="Height" value={height} minimum={64} onChange={height=>onChange({height})}/>
  </div>;
}
