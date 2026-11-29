import { AppSelect } from "../components/AppSelect";
import { mediaSrc } from "../lib/mediaSrc";
import { confirmRemoval } from "../components/HoldDelete";
import {
  useCallback, useLayoutEffect, useRef, useState, useEffect,
  type CSSProperties, type KeyboardEvent, type PointerEvent,
} from "react";
import { appendSample, initialInk, DrawingInspector, InkStroke, strokeBounds, type Drawing, type Ink } from "./drawing";
import { Pencil, CornerUpRight, Hand, Maximize, Minus, MousePointer2, Plus, Redo2, StickyNote, Type, Undo2 } from "lucide-react";
import { ArrowInspector, GraphArrow, EdgeHandles, NodePorts, type Port, type GraphEdge, type ArrowStyle } from "./GraphArrow";
export type { GraphEdge } from "./GraphArrow";
import "./graphs.css";
import { GraphInspector, ImageDimensions } from "./GraphInspector";
import { DimensionField, StickyDimensions } from "./StickyDimensions";
import "./stickySizing.css";
import { GraphImageButton, useGraphImages } from "./graphImages";
import "./graphImages.css";
import { TextAppearance } from "./TextAppearance";
import { GraphLinkCard, GraphLinkFields, linkDetails, openGraphLink, webAddress, type LinkDetails } from "./GraphLink";

type Point = {x: number; y: number};
type View = Point & {zoom: number};
type Kind = "text" | "sticky" | "image" | "link";
type Tool = "select" | "pan" | "text" | "sticky" | "connect" | "draw";
type Font = "sans" | "serif" | "mono" | "hand" | "anton" | "book" | "humanist" | "geometric";
type Color = "butter" | "sage" | "rose" | "slate";
type Weight = 400 | 500 | 600 | 700;
export type GraphNode = Point & {id: string; kind: Kind; text: string; font: Font; size: number; weight: Weight; color: Color; textColor?: string; width?: number; height?: number; src?: string; url?:string; preview?:LinkDetails};
export type GraphDocument = {version: 1; nodes: GraphNode[]; edges: GraphEdge[]; drawings?: Drawing[]};
export const emptyGraph = (): GraphDocument => ({version: 1, nodes: [], edges: []});

const tools = [
  {id:"select", label:"Select", icon:MousePointer2, key:"V"}, {id:"pan", label:"Pan", icon:Hand, key:"H"},
  {id:"text", label:"Text", icon:Type, key:"T"}, {id:"sticky", label:"Sticky note", icon:StickyNote, key:"N"},
  {id:"draw", label:"Draw", icon:Pencil, key:"B"},
  {id:"connect", label:"Connect", icon:CornerUpRight, key:"A"},
] as const;
const fonts = {sans:"system-ui, sans-serif", serif:"Georgia, 'Times New Roman', serif", mono:"Consolas, 'Courier New', monospace", hand:"'Segoe Print', 'Bradley Hand', cursive", anton:"'Folio Anton', Impact, sans-serif", book:"'Palatino Linotype', Palatino, Georgia, serif", humanist:"'Trebuchet MS', Verdana, sans-serif", geometric:"'Century Gothic', 'Avenir Next', Arial, sans-serif"};
const widths = {text:250, sticky:216, image:240, link:292};
const colors: Color[] = ["butter", "sage", "rose", "slate"];
const weights = [[400,"Regular"],[500,"Medium"],[600,"Semibold"],[700,"Bold"]] as const;
const limitZoom = (n:number) => Math.min(3,Math.max(.2,n));
const around = (view:View, at:Point, change:number):View => {
  const zoom = limitZoom(view.zoom * change);
  return {zoom,x:at.x-(at.x-view.x)*zoom/view.zoom,y:at.y-(at.y-view.y)*zoom/view.zoom};
};
type Selection = {kind:"node"|"edge"|"drawing"; id:string} | null;
type Drag = {pointer:number; start:Point; moved:boolean} & (
  {kind:"drawing"; stroke:Drawing} | {kind:"move-drawing"; stroke:Drawing} |
  {kind:"resize"; node:GraphNode; width:number; height:number} |
  {kind:"pan"; original:View} | {kind:"node"; node:GraphNode} | {kind:"tap"; target:string | null} |
  {kind:"wire"; edge:GraphEdge} | {kind:"move-edge"; edge:GraphEdge; side:"start"|"end"|"line"}
);
function resizeBox(drag:Extract<Drag,{kind:"resize"}>, dx:number, dy:number) {
  const {width,height}=drag;
  if (drag.node.kind==="text" || drag.node.kind==="link") {
    const minWidth=drag.node.kind==="text"?48:144;
    return {width:Math.min(4096,Math.max(minWidth,Math.round(width+dx)))};
  }
  if (drag.node.kind==="sticky") {
    return {width:Math.min(4096,Math.max(96,Math.round(width+dx))),height:Math.min(4096,Math.max(64,Math.round(height+dy)))};
  }
  const factor=1+(dx*width+dy*height)/(width*width+height*height);
  const scale=Math.max(1/Math.min(width,height),Math.min(4096/Math.max(width,height),factor));
  return {width:Math.round(width*scale),height:Math.round(height*scale)};
}
function shifted(edge:GraphEdge, dx:number, dy:number):GraphEdge {
  const move=(p:Point)=>({x:p.x+dx,y:p.y+dy});
  return {...edge,...(!edge.from && edge.start?{start:move(edge.start)}:{}),...(!edge.to && edge.end?{end:move(edge.end)}:{})};
}
function GraphItem({node, chosen, connecting, editing, onText, onFinish, onMeasure}:{
  node:GraphNode;chosen:boolean;connecting:boolean;editing:boolean;onText:(text:string)=>void;
  onFinish:(cancel:boolean,focus?:boolean)=>void;onMeasure:(id:string,width:number,height:number)=>void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const measure = useRef(onMeasure);
  measure.current=onMeasure;
  useLayoutEffect(()=>{
    const el=element.current;
    if(!el) return;
    const update=()=>measure.current(node.id,el.offsetWidth,el.offsetHeight);
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[node.id]);
  useLayoutEffect(()=>{
    const el=input.current;
    if(editing && el){ el.focus({preventScroll:true});el.setSelectionRange(el.value.length,el.value.length); }
  },[editing]);
  useLayoutEffect(()=>{
    if(input.current){input.current.style.height="0px";input.current.style.height=input.current.scrollHeight+"px";}
  },[editing,node.text,node.size,node.font,node.weight,node.width]);
  const style:CSSProperties = {position:"absolute",left:node.x,top:node.y,width:node.width??(node.kind==="text"&&!editing?"max-content":widths[node.kind]),maxWidth:node.width??widths[node.kind],boxSizing:"border-box",
    ...(node.kind==="sticky"?{width:node.width??widths.sticky,maxWidth:"none",minHeight:node.height??120}:{}),
    color:node.textColor,fontFamily:fonts[node.font],fontSize:node.size,fontWeight:node.font==="anton"?400:node.weight};
  if(node.kind==="image") Object.assign(style,{width:node.width??240,height:node.height??160,maxWidth:"none"});
  return <div ref={element} className="gc-node" role="group" aria-label={({text:"Text: ",sticky:"Sticky note: ",image:"Image: ",link:"Link: "}[node.kind])+(node.text||node.preview?.title||node.url||"Empty")}
    tabIndex={editing?-1:0} data-id={node.id} data-kind={node.kind} data-color={node.color} data-selected={chosen} data-source={connecting} data-editing={editing} style={style}>
    {node.kind==="link"?<GraphLinkCard url={node.url??""} title={node.text} details={node.preview}/>:node.kind==="image"?<img src={node.src && mediaSrc(node.src)} alt={node.text || "Graph image"} draggable={false}/>:editing?<textarea ref={input} className="gc-node-editor" rows={1} aria-label={node.kind==="text"?"Edit text":"Edit sticky note"}
      placeholder={node.kind==="text"?"Write here…":"Write a note…"} value={node.text} onChange={e=>onText(e.target.value)} onBlur={()=>onFinish(false)}
      onKeyDown={e=>{if(e.nativeEvent.isComposing || ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="s"))return;if(e.key==="Escape" || (e.key==="Enter" && (e.ctrlKey||e.metaKey))){e.preventDefault();e.stopPropagation();onFinish(e.key==="Escape",true);}else e.stopPropagation();}}
    />:<div className="gc-node-text">{node.text || (node.kind==="text"?"Text":"Sticky note")}</div>}
    {chosen&&!editing&&<span className="gc-resize-handle" data-resize-handle="" aria-hidden="true" title={node.kind==="text"||node.kind==="link"?"Drag to change width":"Drag to resize"}/>}
  </div>;
}

export function GraphCanvas({value,onChange}:{value:GraphDocument;onChange:(next:GraphDocument)=>void}) {
  const stage=useRef<HTMLDivElement>(null);
  const current=useRef(value), notify=useRef(onChange);
  notify.current=onChange;
  useLayoutEffect(()=>{current.current=value;},[value]);
  const [tool,setTool]=useState<Tool>("select");
  const [view,setView]=useState<View>({x:0,y:0,zoom:1});
  const [ink,setInk]=useState<Ink>(initialInk);
  const [inkGhost,setInkGhost]=useState<Drawing|null>(null);
  const [selection,select]=useState<Selection>(null);
  const focusInk=useCallback((id:string)=>{if(tool==="select")select({kind:"drawing",id});},[tool]);
  const [linkError,setLinkError]=useState("");
  const [source,setSource]=useState<{id:string;port:Port}|null>(null);
  const [editing,setEditing]=useState<string|null>(null);
  const edit=useRef<{id:string;base:GraphDocument}|null>(null);
  const drag=useRef<Drag|null>(null), lastTap=useRef<{id:string|null;time:number;p:Point}|null>(null);
  const space=useRef(false);
  const [ghost,setGhost]=useState<(Point & {id:string})|null>(null);
  const [edgeGhost,setEdgeGhost]=useState<GraphEdge|null>(null);
  const [resizePreview,setResizePreview]=useState<{id:string;width:number;height?:number}|null>(null);
  const [isPanning,setIsPanning]=useState(false);
  const [bounds,setBounds]=useState<Record<string,{width:number;height:number}>>({});
  const undo=useRef<GraphDocument[]>([]), redo=useRef<GraphDocument[]>([]);
  const [,refresh]=useState(0);
  const drawings=value.drawings??[];
  const selectedDrawing=drawings.find(s=>selection?.kind==="drawing"&&selection.id===s.id);
  function changeInk(next:Ink,preset=false){
    if(!selectedDrawing){setInk(next);return;}
    if(preset)setInk(previous=>({...previous,color:next.color}));
    if(next.color===selectedDrawing.color && next.brush===selectedDrawing.brush && next.thickness===selectedDrawing.thickness)return;
    const doc=current.current;
    commit({...doc,drawings:doc.drawings?.map(s=>s.id===selectedDrawing.id?{...s,...next}:s)});
  }
  const selectedEdge=value.edges.find(e=>selection?.kind==="edge" && e.id===selection.id);
  function styleEdge(style:ArrowStyle){
    if(!selectedEdge)return;
    const d=current.current;
    commit({...d,edges:d.edges.map(e=>e.id===selectedEdge.id?{...e,...style}:e)});
  }
  const selected=value.nodes.find(n=>selection?.kind==="node" && n.id===selection.id);
  const nodes=value.nodes.map(n=>resizePreview?.id===n.id?{...n,...resizePreview}:ghost?.id===n.id?{...n,x:ghost.x,y:ghost.y}:n);
  const boxes=new Map(nodes.map(n=>[n.id,{x:n.x,y:n.y,width:bounds[n.id]?.width || n.width || widths[n.kind],height:bounds[n.id]?.height || n.height || (n.kind==="sticky"?130:54)}]));
  const edges=value.edges.map(edge=>edge.id===edgeGhost?.id?edgeGhost:edge);
  if(edgeGhost && !value.edges.some(e=>e.id===edgeGhost.id))edges.push(edgeGhost);
  function remember(before:GraphDocument) {
    undo.current=[...undo.current.slice(-79),before];redo.current=[];refresh(n=>n+1);
  }
  function publish(next:GraphDocument){current.current=next;notify.current(next);}
  function commit(next:GraphDocument){remember(current.current);publish(next);}
  function updateNode(id:string,props:Partial<GraphNode>,live=false) {
    const d=current.current;
    const next={...d,nodes:d.nodes.map(n=>n.id===id?{...n,...props}:n)};
    if(live)publish(next);else commit(next);
  }
  function finishEdit(cancel:boolean,focus=false) {
    const session=edit.current;if(!session)return;
    edit.current=null;setEditing(null);
    if(cancel){publish(session.base);if(!session.base.nodes.some(n=>n.id===session.id))select(null);}
    else if(current.current!==session.base)remember(session.base);
    if(focus)stage.current?.focus({preventScroll:true});
  }
  function fitTextWidth(node:GraphNode){
    const el=Array.from(stage.current?.querySelectorAll<HTMLElement>(".gc-node")??[]).find(item=>item.dataset.id===node.id);
    if(!el)return;
    // Measure with the actual typeface and padding, independent of canvas zoom.
    const sample=el.cloneNode(false) as HTMLElement;
    sample.removeAttribute("data-id");
    sample.textContent=node.text||"Text";
    Object.assign(sample.style,{visibility:"hidden",pointerEvents:"none",width:"max-content",maxWidth:"none",whiteSpace:"pre"});
    el.parentElement!.appendChild(sample);
    const width=Math.min(4096,Math.max(48,sample.offsetWidth+1));
    sample.remove();
    if(node.width!==width)updateNode(node.id,{width});
  }
  function startEdit(id:string,base=current.current){
    const item=current.current.nodes.find(node=>node.id===id);
    if(item?.kind==="image")return;
    if(item?.kind==="link"){openLink(item);return;}
    if(edit.current?.id===id)return;
    finishEdit(false);edit.current={id,base};setEditing(id);select({kind:"node",id});setTool("select");setSource(null);lastTap.current=null;
  }
  function add(kind:"text"|"sticky",p:Point){
    finishEdit(false);const base=current.current;
    const id=crypto.randomUUID();
    const node:GraphNode={id,kind,x:Math.round(p.x),y:Math.round(p.y),text:"",font:kind==="sticky"?"sans":"serif",size:kind==="sticky"?18:28,weight:400,color:"butter"};
    publish({...base,nodes:[...base.nodes,node]});startEdit(id,base);
  }
  function history(back:boolean){
    finishEdit(false);
    const from=back?undo:redo,to=back?redo:undo;const next=from.current.pop();
    if(!next)return;
    to.current.push(current.current);publish(next);select(null);setSource(null);setGhost(null);refresh(n=>n+1);
  }
  async function remove(){
    if(!selection || !await confirmRemoval("Delete selected graph item?"))return;
    const d=current.current,id=selection.id;
    if(selection.kind==="node")commit({...d,nodes:d.nodes.filter(n=>n.id!==id),edges:d.edges.filter(e=>e.from!==id&&e.to!==id)});
    else if(selection.kind==="drawing")commit({...d,drawings:d.drawings?.filter(s=>s.id!==id)});
    else commit({...d,edges:d.edges.filter(e=>e.id!==id)});
    select(null);setSource(null);stage.current?.focus();
  }
  function fit(){
    const el=stage.current;if(!el)return;
    const b=[...boxes.values(),...(current.current.drawings??[]).map(strokeBounds)];
    for(const edge of current.current.edges){
      for(const point of [edge.start,edge.end])if(point)b.push({...point,width:0,height:0});
    }
    if(!b.length)return;
    const left=Math.min(...b.map(v=>v.x)),top=Math.min(...b.map(v=>v.y));
    const w=Math.max(...b.map(v=>v.x+v.width))-left,h=Math.max(...b.map(v=>v.y+v.height))-top;
    const zoom=Math.min(1,limitZoom(Math.min((el.clientWidth-92)/Math.max(w,1),(el.clientHeight-112)/Math.max(h,1))));
    setView({zoom,x:(el.clientWidth-w*zoom)/2-left*zoom,y:(el.clientHeight-h*zoom)/2-top*zoom});
  }
  const initialFit=useRef(false);
  useLayoutEffect(()=>{if(!initialFit.current){initialFit.current=true;fit();}},[value]);
  // Opening the bottom properties sheet can cover the item that summoned it.
  const hasSelection=selection!==null;
  useLayoutEffect(()=>{
    const el=stage.current;
    if(!hasSelection || !el || (el.parentElement?.clientWidth??Infinity)>780)return;
    function reveal(){
      const item=el!.querySelector('[data-selected="true"]');
      if(!item)return;
      const board=el!.getBoundingClientRect(), rect=item.getBoundingClientRect();
      const panel=el!.parentElement?.querySelector(".gc-inspector")?.getBoundingClientRect();
      const bottom=Math.min(board.bottom,panel?.top??board.bottom)-64;
      const available=Math.max(32,bottom-board.top-12);
      const lift=Math.min(rect.top-board.top-12,rect.top+Math.min(rect.height,available)-bottom);
      if(lift>0)setView(v=>({...v,y:v.y-lift}));
    }
    if(!drag.current){const frame=requestAnimationFrame(reveal);return ()=>cancelAnimationFrame(frame);}
    el.addEventListener("pointerup",reveal,{once:true});
    return ()=>el.removeEventListener("pointerup",reveal);
  },[hasSelection]);
  useEffect(()=>{
    const el=stage.current;if(!el)return;
    function wheel(e:WheelEvent){
      if((e.target as Element).closest("textarea"))return;
      e.preventDefault();
      const rect=el!.getBoundingClientRect(),factor=e.deltaMode===1?16:e.deltaMode===2?rect.height:1;
      if(e.ctrlKey||e.metaKey)setView(v=>around(v,{x:e.clientX-rect.left,y:e.clientY-rect.top},Math.exp(-e.deltaY*factor*.008)));
      else setView(v=>({...v,x:v.x-(e.shiftKey && !e.deltaX?e.deltaY:e.deltaX)*factor,y:v.y-(e.shiftKey?0:e.deltaY)*factor}));
    }
    const reset=(e:globalThis.KeyboardEvent)=>{if(e.code==="Space")space.current=false;};
    const blur=()=>{setInkGhost(null);space.current=false;drag.current=null;setGhost(null);setResizePreview(null);setEdgeGhost(null);setIsPanning(false);};
    el.addEventListener("wheel",wheel,{passive:false});window.addEventListener("keyup",reset);window.addEventListener("blur",blur);
    return ()=>{el.removeEventListener("wheel",wheel);window.removeEventListener("keyup",reset);window.removeEventListener("blur",blur);};
  },[]);
  function world(p:Point):Point{
    const r=stage.current!.getBoundingClientRect();return {x:(p.x-r.left-view.x)/view.zoom,y:(p.y-r.top-view.y)/view.zoom};
  }
  function choose(next:Tool){
    const prior=drag.current;
    setInkGhost(null);
    setResizePreview(null);
    drag.current=null;
    if(prior && stage.current?.hasPointerCapture(prior.pointer))stage.current.releasePointerCapture(prior.pointer);
    setGhost(null);setEdgeGhost(null);setIsPanning(false);
    finishEdit(false);setTool(next);setSource(null);lastTap.current=null;
    if(next!=="select")select(null);
    stage.current?.focus({preventScroll:true});
  }
  function link(id:string,port:Port="auto"){
    if(!source){setSource({id,port});return;}
    if(source.id===id){setSource(null);return;}
    saveEdge({id:crypto.randomUUID(),from:source.id,to:id,fromPort:source.port,toPort:port});
  }
  function attachment(element:Element|null){
    const port=element?.closest<SVGGElement>(".gc-port");
    return {id:port?.dataset.node??element?.closest<HTMLElement>(".gc-node")?.dataset.id??null,port:(port?.dataset.port??"auto") as Port};
  }
  function endpoint(edge:GraphEdge, side:"start"|"end", p:Point):GraphEdge {
    const hits=document.elementsFromPoint(p.x,p.y);
    const target=hits.find(el=>el.closest(".gc-port"))??hits.find(el=>el.closest(".gc-node"));
    const {id,port}=attachment(target??null), nodeField=side==="start"?"from":"to",portField=side==="start"?"fromPort":"toPort";
    const next={...edge,[nodeField]:id,[portField]:id?port:undefined};
    if(id)delete next[side];else next[side]=world(p);
    return next;
  }
  function saveEdge(edge:GraphEdge){
    if(edge.from && edge.from===edge.to)return;
    const d=current.current;
    const duplicate=edge.from&&edge.to?d.edges.find(e=>e.id!==edge.id&&e.from===edge.from&&e.to===edge.to&&(e.fromPort??"auto")===(edge.fromPort??"auto")&&(e.toPort??"auto")===(edge.toPort??"auto")):undefined;
    if(!duplicate)commit({...d,edges:d.edges.some(e=>e.id===edge.id)?d.edges.map(e=>e.id===edge.id?edge:e):[...d.edges,edge]});
    select({kind:"edge",id:duplicate?.id||edge.id});setSource(null);setTool("select");
  }
  function down(e:PointerEvent<HTMLDivElement>){
    if(drag.current||!e.isPrimary||(e.button!==0&&e.button!==1))return;
    const target=e.target as Element;
    if(target.closest("textarea"))return;
    const start={x:e.clientX,y:e.clientY}, el=e.currentTarget;
    const {id,port}=attachment(target);
    const inkId=target.closest("[data-ink-id]")?.getAttribute("data-ink-id");
    const eid=target.closest<HTMLElement>(".gc-edge")?.dataset.id;
    finishEdit(false);el.focus({preventScroll:true});
    if(tool==="pan"||space.current||e.button===1){
      drag.current={kind:"pan",pointer:e.pointerId,start,moved:false,original:view};setIsPanning(true);
    }else if(tool==="draw"){
      const point=world(start);
      const stroke={...ink,...point,id:crypto.randomUUID(),points:[{x:0,y:0}]};
      drag.current={kind:"drawing",pointer:e.pointerId,start,moved:false,stroke};setInkGhost(stroke);
    }else if(tool==="select"&&inkId){
      const stroke=current.current.drawings?.find(s=>s.id===inkId);
      if(!stroke)return;
      select({kind:"drawing",id:inkId});lastTap.current=null;
      drag.current={kind:"move-drawing",pointer:e.pointerId,start,moved:false,stroke};
    }else if(tool==="connect"){
      const p=world(start),edge:GraphEdge={id:crypto.randomUUID(),from:id,to:null,fromPort:id?port:undefined,...(!id?{start:p}:{}),end:p};
      drag.current={kind:"wire",pointer:e.pointerId,start,moved:false,edge};
    }else if(tool==="select"&&eid){
      const edge=current.current.edges.find(v=>v.id===eid);if(!edge)return;
      select({kind:"edge",id:eid});lastTap.current=null;
      const side=target.closest("[data-endpoint]")?.getAttribute("data-endpoint");
      if(side==="start"||side==="end")setEdgeGhost(edge);
      if(side!=="start" && side!=="end" && edge.from && edge.to)return;
      drag.current={kind:"move-edge",pointer:e.pointerId,start,moved:false,edge,side:side==="start"||side==="end"?side:"line"};
    }
    else if(tool==="select"&&id){
      const node=current.current.nodes.find(n=>n.id===id);if(!node)return;
      select({kind:"node",id});
      const box=boxes.get(id);
      if(target.closest("[data-resize-handle]")&&box){
        drag.current={kind:"resize",pointer:e.pointerId,start,moved:false,node,width:box.width,height:box.height};
      }else drag.current={kind:"node",pointer:e.pointerId,start,moved:false,node};
    }else{
      if(tool==="select")select(null);
      drag.current={kind:"tap",pointer:e.pointerId,start,moved:false,target:id};
    }
    e.preventDefault();el.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent<HTMLDivElement>){
    const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
    const dx=e.clientX-d.start.x,dy=e.clientY-d.start.y;
    if(d.kind==="drawing"){
      const rect=e.currentTarget.getBoundingClientRect();
      const native=e.nativeEvent, samples=native.getCoalescedEvents?.()??[];
      for(const sample of samples.length?samples:[native]){
        appendSample(d.stroke.points,{x:(sample.clientX-rect.left-view.x)/view.zoom-d.stroke.x,y:(sample.clientY-rect.top-view.y)/view.zoom-d.stroke.y},view.zoom);
      }
      setInkGhost({...d.stroke});return;
    }
    if(!d.moved&&Math.hypot(dx,dy)<4)return;d.moved=true;lastTap.current=null;
    const point={x:e.clientX,y:e.clientY};
    if(d.kind==="move-drawing")setInkGhost({...d.stroke,x:d.stroke.x+dx/view.zoom,y:d.stroke.y+dy/view.zoom});
    if(d.kind==="wire")setEdgeGhost(endpoint(d.edge,"end",point));
    if(d.kind==="move-edge")setEdgeGhost(d.side==="line"?shifted(d.edge,dx/view.zoom,dy/view.zoom):endpoint(d.edge,d.side,point));
    if(d.kind==="pan")setView({...d.original,x:d.original.x+dx,y:d.original.y+dy});
    if(d.kind==="resize")setResizePreview({id:d.node.id,...resizeBox(d,dx/view.zoom,dy/view.zoom)});
    if(d.kind==="node")setGhost({id:d.node.id,x:d.node.x+dx/view.zoom,y:d.node.y+dy/view.zoom});
  }
  function up(e:PointerEvent<HTMLDivElement>,cancel=false){
    const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
    drag.current=null;setInkGhost(null);setGhost(null);setResizePreview(null);setEdgeGhost(null);setIsPanning(false);
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    if(cancel||d.kind==="pan")return;
    const p={x:e.clientX,y:e.clientY};
    if(d.kind==="drawing"){
      const point=world(p),doc=current.current;
      appendSample(d.stroke.points,{x:point.x-d.stroke.x,y:point.y-d.stroke.y},view.zoom,true);
      commit({...doc,drawings:[...(doc.drawings??[]),d.stroke]});return;
    }
    if(d.kind==="move-drawing"){
      if(d.moved){
        const doc=current.current;
        commit({...doc,drawings:doc.drawings?.map(s=>s.id===d.stroke.id?{...s,x:s.x+(p.x-d.start.x)/view.zoom,y:s.y+(p.y-d.start.y)/view.zoom}:s)});
      }
      return;
    }
    if(d.kind==="resize"){
      if(d.moved)updateNode(d.node.id,resizeBox(d,(p.x-d.start.x)/view.zoom,(p.y-d.start.y)/view.zoom));
      return;
    }
    if(d.kind==="wire"){
      if(d.moved)saveEdge(endpoint(d.edge,"end",p));
      else if(d.edge.from)link(d.edge.from,d.edge.fromPort);
      else setSource(null);
      return;
    }
    if(d.kind==="move-edge"){
      if(d.moved)saveEdge(d.side==="line"?shifted(d.edge,(p.x-d.start.x)/view.zoom,(p.y-d.start.y)/view.zoom):endpoint(d.edge,d.side,p));
      return;
    }
    if(d.moved){
      if(d.kind==="node")updateNode(d.node.id,{x:Math.round(d.node.x+(p.x-d.start.x)/view.zoom),y:Math.round(d.node.y+(p.y-d.start.y)/view.zoom)});
      return;
    }
    const id=d.kind==="node"?d.node.id:d.target;
    if(tool==="sticky"||tool==="text"){add(tool,world(p));return;}
    const last=lastTap.current, time=performance.now();
    if(last && last.id===id && time-last.time<400 && Math.hypot(p.x-last.p.x,p.y-last.p.y)<16){
      lastTap.current=null;if(id)startEdit(id);else add("text",world(p));
    }else lastTap.current={id,time,p};
  }
  function key(e:KeyboardEvent<HTMLDivElement>){
    if((e.target as Element).closest("textarea,input,.app-select"))return;
    const k=e.key.toLowerCase(),cmd=e.ctrlKey||e.metaKey;
    if(cmd&&(k==="z"||k==="y")){e.preventDefault();e.stopPropagation();history(k==="z"&&!e.shiftKey);return;}
    if(cmd||e.altKey)return;
    if((e.target as Element).closest("button") && (k===" "||k==="enter"))return;
    if(k==="escape"){e.preventDefault();choose("select");select(null);return;}
    if(k==="backspace"||k==="delete"){e.preventDefault();e.stopPropagation();remove();return;}
    if(k===" "){e.preventDefault();space.current=true;return;}
    const focused=(e.target as HTMLElement).closest<HTMLElement>(".gc-node")?.dataset.id;
    if(k==="enter"){
      e.preventDefault();
      if(tool==="connect" && focused)link(focused);
      else if(focused || selected)startEdit(focused||selected!.id);
      else if(tool==="sticky"||tool==="text"){
        const r=stage.current!.getBoundingClientRect();add(tool,world({x:r.left+r.width/2-72,y:r.top+r.height/2-24}));
      }
      return;
    }
    if(selectedDrawing && k.startsWith("arrow")){
      const step=e.shiftKey?10:1; e.preventDefault();
      const doc=current.current;
      commit({...doc,drawings:doc.drawings?.map(s=>s.id===selectedDrawing.id?{...s,x:s.x+(k==="arrowright"?step:k==="arrowleft"?-step:0),y:s.y+(k==="arrowdown"?step:k==="arrowup"?-step:0)}:s)});
      return;
    }
    if(selected && k.startsWith("arrow")){
      const step=e.shiftKey?10:1;
      e.preventDefault();updateNode(selected.id,{x:selected.x+(k==="arrowright"?step:k==="arrowleft"?-step:0),y:selected.y+(k==="arrowdown"?step:k==="arrowup"?-step:0)});return;
    }
    const next=tools.find(t=>t.key.toLowerCase()===k);
    if(next){e.preventDefault();choose(next.id);}
  }
  const isCenterEdge=(e:GraphEdge)=>e.fromPort==="center"||e.toPort==="center";
  const portMode=tool==="connect"||(drag.current?.kind==="move-edge"&&drag.current.side!=="line");
  const hint=tool==="draw"?"Draw on the canvas · V to select a stroke":tool==="connect"?(source?"Choose the destination":"Drag between attachment dots, or click two objects"):tool==="pan"?"Drag to pan":tool==="sticky"?"Click to place a sticky note":tool==="text"?"Click to place text":"";
  function zoom(factor:number){const el=stage.current;if(el)setView(v=>around(v,{x:el.clientWidth/2,y:el.clientHeight/2},factor));}
  const images=useGraphImages(stage,world,(items,at)=>{
    choose("select");
    const added:GraphNode[]=items.map((item,index)=>({
      ...item,id:crypto.randomUUID(),kind:"image",font:"sans",size:18,weight:400,color:"butter",
      x:Math.round(at.x-item.width/2+index*24),y:Math.round(at.y-item.height/2+index*24),
    }));
    const doc=current.current;
    commit({...doc,nodes:[...doc.nodes,...added]});
    select({kind:"node",id:added[added.length-1].id});
  });
  function openLink(node:GraphNode){
    setLinkError("");
    void openGraphLink(node.url??"").catch(()=>setLinkError("Couldn't open this link in your browser."));
  }
  function refreshLink(id:string,url:URL){
    void linkDetails(url).then(preview=>{
      if(!preview || !stage.current?.isConnected || !current.current.nodes.some(n=>n.id===id && n.url===url.href))return;
      updateNode(id,{preview},true);
    }).catch(()=>{ /* The local preview stays available offline. */ });
  }
  const pasteLink=useRef<(url:URL,at?:Point)=>void>(()=>{});
  pasteLink.current=(url,at)=>{
    const el=stage.current;if(!el)return;
    const rect=el.getBoundingClientRect();
    const center=world(at??{x:rect.left+rect.width/2,y:rect.top+rect.height/2});
    choose("select");setLinkError("");
    const node:GraphNode={id:crypto.randomUUID(),kind:"link",url:url.href,text:"",
      x:Math.round(center.x-widths.link/2),y:Math.round(center.y-56),font:"sans",size:16,weight:400,color:"butter"};
    const doc=current.current;
    commit({...doc,nodes:[...doc.nodes,node]});select({kind:"node",id:node.id});refreshLink(node.id,url);
  };
  useEffect(()=>{
    const el=stage.current;if(!el)return;
    function address(data:DataTransfer){
      return webAddress(data.getData("text/uri-list").split(/\r?\n/).find(s=>s&&!s.startsWith("#")) || data.getData("text/plain"));
    }
    function paste(event:ClipboardEvent){
      const el=stage.current, data=event.clipboardData;
      if(!el?.isConnected||!el.getClientRects().length||el.closest('[inert],[aria-hidden="true"]')||event.defaultPrevented||!data||data.files.length)return;
      if((event.target as Element).closest?.('input,textarea,[contenteditable="true"],[role="dialog"]'))return;
      const url=address(data);if(!url)return;
      event.preventDefault();pasteLink.current(url);
    }
    function over(event:DragEvent){
      if(event.dataTransfer?.types.includes("text/uri-list")) event.preventDefault();
    }
    function drop(event:DragEvent){
      const data=event.dataTransfer;
      if(!data || data.files.length || event.defaultPrevented)return;
      const url=address(data);if(!url)return;
      event.preventDefault();pasteLink.current(url,{x:event.clientX,y:event.clientY});
    }
    document.addEventListener("paste",paste);el.addEventListener("dragover",over);el.addEventListener("drop",drop);
    return ()=>{document.removeEventListener("paste",paste);el.removeEventListener("dragover",over);el.removeEventListener("drop",drop);};
  },[]);
  return <div className="gc-canvas" onKeyDown={key} data-image-over={images.over}>
    <div className="gc-stage" ref={stage} role="region" aria-label="Graph canvas" tabIndex={0}
      style={{"--gc-grid-size":(24*view.zoom)+"px","--gc-grid-x":view.x+"px","--gc-grid-y":view.y+"px","--gc-handle-scale":1/view.zoom} as CSSProperties} data-tool={tool} data-panning={isPanning}
      onPointerDown={down} onPointerMove={move} onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>up(e,true)}
      onFocus={e=>{const id=(e.target as HTMLElement).closest<HTMLElement>(".gc-node")?.dataset.id;if(id && tool==="select")select({kind:"node",id});}}>
      <div className="gc-world" style={{position:"absolute",left:0,top:0,transformOrigin:"0 0",transform:`translate(${view.x}px, ${view.y}px) scale(${view.zoom})`}}>
        <svg className="gc-links" width={1} height={1} overflow="visible" style={{position:"absolute",left:0,top:0}}>
          {edges.filter(e=>!isCenterEdge(e)).map(e=><GraphArrow key={e.id} edge={e} boxes={boxes} zoom={view.zoom}
            selected={selectedEdge?.id===e.id} onSelect={()=>select({kind:"edge",id:e.id})}/>)}
        </svg>
        {nodes.map(n=><GraphItem key={n.id} node={n} chosen={selected?.id===n.id} connecting={source?.id===n.id} editing={editing===n.id}
          onText={text=>updateNode(n.id,{text},true)} onFinish={finishEdit} onMeasure={(id,width,height)=>setBounds(prev=>prev[id]?.height===height && prev[id]?.width===width?prev:{...prev,[id]:{width,height}})}/>)}
        <svg className="gc-ink-layer" width={1} height={1} overflow="visible">
          {drawings.map(s=><InkStroke key={s.id} stroke={inkGhost?.id===s.id?inkGhost:s} zoom={view.zoom} selected={selectedDrawing?.id===s.id}
            onFocus={focusInk}/>)}
          {inkGhost&&!drawings.some(s=>s.id===inkGhost.id)&&<InkStroke stroke={inkGhost} zoom={view.zoom} selected={false} onFocus={()=>{}}/>}
        </svg>
        <svg className="gc-port-layer" width={1} height={1} overflow="visible">
          {edges.filter(isCenterEdge).map(e=><GraphArrow key={e.id} edge={e} boxes={boxes} zoom={view.zoom}
            selected={selectedEdge?.id===e.id} onSelect={()=>select({kind:"edge",id:e.id})}/>)}
          {portMode&&<NodePorts boxes={boxes} zoom={view.zoom} source={source} onChoose={tool==="connect"?link:undefined}/>}
          {selectedEdge&&!portMode&&<EdgeHandles edge={edgeGhost??selectedEdge} boxes={boxes} zoom={view.zoom}/>}
        </svg>
      </div>
      {!nodes.length&&!edges.length&&!drawings.length&&!inkGhost&&<div className="gc-empty"><h2>Place your first idea.</h2><p>Double-click to write, or drop an image here.</p></div>}
    </div>
    <div className="gc-tools" role="toolbar" aria-label="Graph tools">{tools.map(({id,label,icon:Icon,key:shortcut})=>
      <button type="button" className="gc-tool" key={id} aria-label={label} title={`${label} (${shortcut})`} aria-pressed={tool===id} onClick={()=>choose(id)}><Icon size={18}/><span className="gc-tool-label">{label}</span></button>)}
      <GraphImageButton onChoose={files=>void images.insert(files)}/></div>
    <GraphInspector kind={selected?.kind ?? (tool==="draw"||selectedDrawing?"drawing":selection?.kind==="edge"?"edge":"idle")} onDelete={selection?remove:undefined} onClose={()=>{if(tool==="draw")choose("select");finishEdit(false);select(null);stage.current?.focus();}}>
      {selected&&(selected.kind==="text"||selected.kind==="sticky")&&<TextAppearance key={selected.id} size={selected.size} color={selected.textColor} onHistory={history}
        onSize={(size,continuing)=>updateNode(selected.id,{size},continuing)} onColor={textColor=>{if(textColor!==selected.textColor)updateNode(selected.id,{textColor});}}/>}
      {selected&&(selected.kind==="text"||selected.kind==="sticky")&&<button className="gc-edit-content" type="button" onClick={()=>startEdit(selected.id)}><Pencil size={15}/>Edit text</button>}
      {selected&&(selected.kind==="text"||selected.kind==="link")&&<fieldset className="gc-box-layout"><legend>Box size</legend>
        <DimensionField key={selected.id} objectName={selected.kind==="text"?"Text":"Link"} name="Width" minimum={selected.kind==="text"?48:144}
          value={selected.width??bounds[selected.id]?.width??widths[selected.kind]} onChange={width=>updateNode(selected.id,{width})}/>
        {selected.kind==="text"&&<button type="button" onClick={()=>fitTextWidth(selected)}>Fit width to text</button>}
      </fieldset>}
      {tool==="draw"||selectedDrawing?<DrawingInspector ink={selectedDrawing??ink} onChange={changeInk}/>:selected?.kind==="link"?<GraphLinkFields key={JSON.stringify([selected.id,selected.url,selected.text])} url={selected.url??""} title={selected.text} onOpen={()=>openLink(selected)} onApply={(url,text)=>{
        const changed=url!==selected.url;
        updateNode(selected.id,{url,text,...(changed?{preview:undefined}:{})});
        if(changed)refreshLink(selected.id,new URL(url));
      }}/>:selected?.kind==="image"?<ImageDimensions key={selected.id} description={selected.text} onDescription={(text,continuingEdit)=>updateNode(selected.id,{text},continuingEdit)} width={selected.width??240} height={selected.height??160} onResize={(width,height)=>updateNode(selected.id,{width,height})}/>:selected?<><label>Typeface<AppSelect aria-label="Font" value={selected.font} onChange={e=>updateNode(selected.id,{font:e.target.value as Font})}><option value="serif">Serif</option><option value="sans">Sans serif</option><option value="mono">Monospace</option><option value="hand">Handwritten</option><option value="book">Palatino</option><option value="humanist">Trebuchet</option><option value="geometric">Century Gothic</option><option value="anton">Poster · Anton</option></AppSelect></label>
        {selected.font!=="anton"&&<label>Weight<AppSelect aria-label="Font weight" value={selected.weight} onChange={e=>updateNode(selected.id,{weight:Number(e.target.value) as Weight})}>{weights.map(([w,name])=><option key={w} value={w}>{name}</option>)}</AppSelect></label>}
        {selected.kind==="sticky"&&<StickyDimensions key={selected.id} width={selected.width??widths.sticky} height={selected.height??bounds[selected.id]?.height??120} onChange={props=>updateNode(selected.id,props)}/>}
        {selected.kind==="sticky"&&<fieldset className="gc-paper-options"><legend>Paper color</legend><div className="gc-colors">{colors.map(c=><button key={c} type="button" className="gc-color" data-color={c} aria-label={c+" paper"} title={c+" paper"} aria-pressed={selected.color===c} onClick={()=>updateNode(selected.id,{color:c})}/>)}</div></fieldset>}
      </>:selectedEdge && <ArrowInspector edge={selectedEdge} onChange={styleEdge}/>}
    </GraphInspector>
    <div className="gc-controls" role="group" aria-label="Canvas navigation">
      <button type="button" aria-label="Undo" title="Undo" disabled={!undo.current.length&&!editing} onClick={()=>history(true)}><Undo2 size={16}/></button>
      <button type="button" aria-label="Redo" title="Redo" disabled={!redo.current.length} onClick={()=>history(false)}><Redo2 size={16}/></button>
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={view.zoom<=.2} onClick={()=>zoom(1/1.2)}><Minus size={15}/></button>
      <span className="gc-zoom">{Math.round(view.zoom*100)}%</span>
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={view.zoom>=3} onClick={()=>zoom(1.2)}><Plus size={15}/></button>
      <button type="button" aria-label="Fit graph" title="Fit graph" disabled={!nodes.length&&!edges.length&&!drawings.length} onClick={fit}><Maximize size={15}/></button>
    </div>
    <div role="status" className="gc-hint">{images.over?"Drop images here":images.message||linkError||hint}</div>
  </div>;
}
