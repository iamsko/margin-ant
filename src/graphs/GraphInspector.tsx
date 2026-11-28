import { useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Image as ImageIcon, Link2, MousePointer2, Pencil, StickyNote, Trash2, Type, X } from "lucide-react";
import "./graphInspector.css";

const titles = { text: "Text", sticky: "Sticky note", image: "Image", link: "Link", drawing: "Drawing", edge: "Arrow", idle: "Properties" };
const icons = { text: Type, sticky: StickyNote, image: ImageIcon, link: Link2, drawing: Pencil, edge: ArrowUpRight, idle: MousePointer2 };

export function GraphInspector({ kind, children, onDelete, onClose }: {
  kind: keyof typeof titles;
  children: ReactNode;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const Icon = icons[kind];
  return <aside className="gc-inspector" data-idle={kind === "idle"} aria-label="Selection formatting">
    <header className="gc-properties-head">
      <Icon size={21} aria-hidden="true"/>
      <h2>{titles[kind]}</h2>
      {kind !== "idle" && <button type="button" aria-label="Deselect" title="Deselect" onClick={onClose}><X size={17}/></button>}
    </header>
    {kind === "idle" ? <div className="gc-properties-idle">
      <p>Select an item to edit its appearance.</p>
      <dl><div><dt>Write on the canvas</dt><dd>Double-click</dd></div><div><dt>Pick up a pen</dt><dd>B</dd></div><div><dt>Paste an image or link</dt><dd>Ctrl + V</dd></div></dl>
    </div> : <><div className="gc-properties-body">{children}</div>
      {onDelete && <footer><button type="button" aria-label="Delete selection" onClick={onDelete}><Trash2 size={15}/>Delete {titles[kind].toLowerCase()}</button></footer>}</>}
  </aside>;
}

export function ImageDimensions({width,height,description,onDescription,onResize}:{
  width:number;height:number;description:string;
  onDescription:(description:string,continuingEdit:boolean)=>void;
  onResize:(width:number,height:number)=>void;
}) {
  const [draft,setDraft]=useState<string|null>(null);
  const editingDescription=useRef(false);
  function apply(){
    const number=Number(draft);
    if(draft?.trim() && Number.isFinite(number) && number>0){
      const ratio=Math.max(1/width,1/height,Math.min(4096/width,4096/height,number/width));
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(w!==width||h!==height)onResize(w,h);
    }
    setDraft(null);
  }
  return <><label className="gc-image-description">Image description
    <input type="text" value={description} onFocus={()=>{editingDescription.current=false;}}
      onChange={event=>{onDescription(event.target.value,editingDescription.current);editingDescription.current=true;}}
      onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();event.currentTarget.blur();}}}/>
  </label><fieldset className="gc-image-dimensions"><legend>Dimensions</legend>
    <label>Width (px)<input type="number" aria-label="Image width" min={1} max={4096} value={draft??Math.round(width)} onChange={e=>setDraft(e.target.value)} onBlur={apply}
      onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>
    <span>Height <strong>{Math.round(height)} px</strong></span>
    <small>Resizes proportionally.</small>
  </fieldset></>;
}
