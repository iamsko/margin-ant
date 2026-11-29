import { AppSelect } from "../components/AppSelect";
import { useLayoutEffect, useRef } from "react";

import "./arrowPorts.css";

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
type Bend = "arc" | "straight" | "reverse";
export const ports = ["center","top","right","bottom","left"] as const;
export type Port = typeof ports[number] | "auto";
type Tips = "end" | "both" | "start" | "none";
type Pattern = "solid" | "dashed" | "dotted";
export type ArrowStyle = { weight?: number; headSize?: number; ink?: string; bend?: Bend; fromPort?:Port; toPort?:Port; tips?:Tips; pattern?:Pattern };
export type GraphEdge = ArrowStyle & { id: string; from: string | null; to: string | null; start?: Point; end?: Point };

const center = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
export function portPosition(box:Box,port:Port="auto",toward:Point=center(box)):Point{
  const c=center(box);
  if(port==="auto"){
    const dx=toward.x-c.x,dy=toward.y-c.y;
    port=Math.abs(dx)/Math.max(box.width,1)>=Math.abs(dy)/Math.max(box.height,1)?(dx>=0?"right":"left"):(dy>=0?"bottom":"top");
  }
  return {x:port==="left"?box.x:port==="right"?box.x+box.width:c.x,
          y:port==="top"?box.y:port==="bottom"?box.y+box.height:c.y};
}
function tipPath(tip:Point,cp:Point,size:number){
  const dx=tip.x-cp.x,dy=tip.y-cp.y;
  const distance=Math.max(.001,Math.hypot(dx,dy)),len=Math.min(size,distance*.8);
  const tx=dx/distance*len,ty=dy/distance*len;
  return `M ${tip.x-tx-ty*.47} ${tip.y-ty+tx*.47} L ${tip.x} ${tip.y} L ${tip.x-tx+ty*.47} ${tip.y-ty-tx*.47}`;
}
function controlPoint(start: Point, end: Point, bend: Bend): Point {
  const dx = end.x - start.x, dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const bendRatio = Math.min(.24, 120 / Math.max(1, distance)) * (bend === "straight" ? 0 : bend === "reverse" ? -1 : 1);
  return { x: (start.x + end.x) / 2 - dy * bendRatio, y: (start.y + end.y) / 2 + dx * bendRatio };
}
export function arrowGeometry(edge: GraphEdge, boxes: Map<string, Box>) {
  const from = edge.from ? boxes.get(edge.from) : undefined;
  const to = edge.to ? boxes.get(edge.to) : undefined;
  const a = from ? center(from) : edge.start;
  const b = to ? center(to) : edge.end;
  if (!a || !b) return;
  const bend = edge.bend ?? "arc";
  const start = from ? portPosition(from,edge.fromPort,b) : a;
  const end = to ? portPosition(to,edge.toPort,a) : b;
  const cp = controlPoint(start, end, bend);
  const size=(edge.headSize??13)+(edge.weight??2)/2;
  const tips=edge.tips??"end";
  const headPath=[tips==="start"||tips==="both"?tipPath(start,cp,size):"",tips==="end"||tips==="both"?tipPath(end,cp,size):""].join(" ").trim();
  const shaft = `M ${start.x} ${start.y} Q ${cp.x} ${cp.y} ${end.x} ${end.y}`;
  return { start, end, shaft, headPath, path: shaft + " " + headPath };
}

export function GraphArrow({ edge, boxes, zoom, selected, onSelect }: {
  edge: GraphEdge; boxes: Map<string, Box>; zoom: number; selected: boolean; onSelect: () => void;
}) {
  const geometry = arrowGeometry(edge, boxes);
  if (!geometry) return null;
  const weight = edge.weight ?? 2;
  return <g className="gc-edge" data-id={edge.id} data-selected={selected} tabIndex={0}
    role="button" aria-label="Select arrow" onFocus={onSelect}>
    <path className="gc-edge-hit" d={geometry.path} strokeWidth={Math.max(16 / zoom, weight + 8)}/>
    <path className="gc-edge-line" d={geometry.shaft} style={{ stroke: edge.ink ?? "var(--gc-wire)", strokeWidth: weight }}
      strokeDasharray={edge.pattern==="dashed"?`${weight*4} ${weight*3}`:edge.pattern==="dotted"?`.01 ${weight*2.8}`:undefined} pointerEvents="none"/>
    {geometry.headPath&&<path className="gc-edge-line" d={geometry.headPath} style={{ stroke: edge.ink ?? "var(--gc-wire)", strokeWidth: weight }} pointerEvents="none"/>}
  </g>;
}

export function EdgeHandles({edge,boxes,zoom}:{edge:GraphEdge;boxes:Map<string,Box>;zoom:number}){
  const geometry=arrowGeometry(edge,boxes);
  if(!geometry)return null;
  return <g className="gc-edge" data-id={edge.id}>
    {(["start","end"] as const).map(side=><g key={side} data-endpoint={side} className="gc-end-handle">
      <circle cx={geometry[side].x} cy={geometry[side].y} r={10/zoom} fill="transparent" pointerEvents="all"/>
      <circle cx={geometry[side].x} cy={geometry[side].y} r={5/zoom} fill="var(--gc-panel)" stroke="var(--gc-accent)" strokeWidth={1.6/zoom} pointerEvents="none"/>
    </g>)}
  </g>;
}
export function NodePorts({boxes,zoom,source,onChoose}:{boxes:Map<string,Box>;zoom:number;source:{id:string;port:Port}|null;onChoose?:(id:string,port:Port)=>void}){
  return Array.from(boxes,([id,box])=>ports.map(port=>{
    const p=portPosition(box,port);
    return <g className="gc-port" key={id+":"+port} data-node={id} data-port={port}
      data-source={source?.id===id&&source.port===port} role="button" tabIndex={onChoose?0:-1} aria-label={port+" attachment"}
      onKeyDown={e=>{if(onChoose&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.stopPropagation();onChoose(id,port);}}}>
      <title>{port[0].toUpperCase()+port.slice(1)} attachment</title>
      <circle cx={p.x} cy={p.y} r={Math.min(10/zoom,Math.min(box.width,box.height)*.22)} fill="transparent" pointerEvents="all"/>
      <circle className="gc-port-dot" cx={p.x} cy={p.y} r={4/zoom} strokeWidth={1.6/zoom} pointerEvents="none"/>
    </g>;
  }));
}

export function ArrowInspector({ edge, onChange }: { edge: GraphEdge; onChange: (style: ArrowStyle) => void }) {
  const color = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = color.current;
    if (input) input.value = edge.ink ?? getComputedStyle(input).getPropertyValue("--gc-wire").trim();
  }, [edge.id, edge.ink]);
  // Native change fires when the picker is committed, keeping the entire gesture one undo step.
  const change = useRef(onChange);
  change.current = onChange;
  useLayoutEffect(() => {
    const input = color.current;
    if (!input) return;
    const commit = () => change.current({ ink: input.value });
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, []);
  return <>
    <label>Line weight<AppSelect aria-label="Arrow line weight" value={edge.weight ?? 2}
      onChange={e => onChange({ weight: Number(e.target.value) })}>
      {[1, 2, 3, 4, 6, 8, 12, 16].map(n => <option key={n} value={n}>{n} px</option>)}
    </AppSelect></label>
    <label>Arrowhead<AppSelect aria-label="Arrowhead size" value={edge.headSize ?? 13}
      onChange={e => onChange({ headSize: Number(e.target.value) })}>
      {[[8, "Small"], [13, "Medium"], [22, "Large"], [34, "Extra large"]].map(([n, label]) => <option key={n} value={n}>{label}</option>)}
    </AppSelect></label>
    <label>Arrowheads<AppSelect aria-label="Arrowhead placement" value={edge.tips??"end"} onChange={e=>onChange({tips:e.target.value as Tips})}>
      <option value="end">At end</option><option value="start">At start</option><option value="both">Both ends</option><option value="none">No heads</option>
    </AppSelect></label>
    <label>Line style<AppSelect aria-label="Arrow line style" value={edge.pattern??"solid"} onChange={e=>onChange({pattern:e.target.value as Pattern})}>
      <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
    </AppSelect></label>
    {(["from","to"] as const).map(field=>{
      const key=field==="from"?"fromPort":"toPort";
      return <label key={field}>{field==="from"?"Start point":"End point"}<AppSelect aria-label={field==="from"?"Start attachment":"End attachment"}
        disabled={!edge[field]} value={edge[field]?(edge[key]??"auto"):"free"} onChange={e=>onChange({[key]:e.target.value as Port})}>
        {!edge[field]&&<option value="free">Free endpoint</option>}
        <option value="auto">Auto · nearest side</option>{ports.map(port=><option key={port} value={port}>{port[0].toUpperCase()+port.slice(1)}</option>)}
      </AppSelect></label>;
    })}
    <label>Path<AppSelect aria-label="Arrow path" value={edge.bend ?? "arc"}
      onChange={e => onChange({ bend: e.target.value as Bend })}>
      <option value="arc">Curve</option><option value="reverse">Reverse curve</option><option value="straight">Straight</option>
    </AppSelect></label>
    <label>Ink<input ref={color} type="color" aria-label="Arrow color"/></label>
  </>;
}
