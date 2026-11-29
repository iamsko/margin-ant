import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import "../styles/library-room-switch.css";
import { roomStep } from "../lib/roomPull";

export type LibraryRoom = "spaces" | "reading" | "second-brain" | "diary";
export const ROOM_PREFERENCE = "folio.library.room";
export const ROOM_ORDER: readonly LibraryRoom[] = ["spaces", "reading", "second-brain", "diary"];
const names: Record<LibraryRoom,string> = {
  spaces: "Spaces", reading: "Reading Room", "second-brain": "Second Brain", diary: "Sketchbook",
};
const wordmarks = {
  spaces: <>Spaces</>,
  reading: <>Reading <em>Room</em></>,
  "second-brain": <>Second <em>Brain</em></>,
  diary: <>Sketch<em>book</em></>,
};
interface Props {
  room: LibraryRoom;
  rooms: readonly LibraryRoom[];
  onSelect: (room: LibraryRoom, direction: number) => void;
  /** Opens the place where more rooms are turned on. */
  onAddRooms?: () => void;
}
export function LibraryRoomSwitch({room,rooms,onSelect,onAddRooms}:Props) {
  const neighbor = (step:number) => rooms[(rooms.indexOf(room) + step + rooms.length) % rooms.length];
  const start = useRef<{id:number;x:number}|null>(null);
  const [distance,setDistance] = useState(0);
  const [open,setOpen] = useState(false);
  const menuId = useId();
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const suppressClick = useRef(false);
  useEffect(()=>{
    if(!open)return;
    nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus({preventScroll:true});
    const outside=(e:globalThis.PointerEvent)=>{
      if(!nav.current?.contains(e.target as Node))setOpen(false);
    };
    document.addEventListener("pointerdown",outside,true);
    return ()=>document.removeEventListener("pointerdown",outside,true);
  },[open]);
  function finish(e:PointerEvent, cancel=false) {
    if(start.current?.id !== e.pointerId) return;
    const dx=e.clientX-start.current.x;
    start.current=null;
    setDistance(0);
    // A drag that stopped short is neither a switch nor a click.
    if(!cancel && Math.abs(dx)>8) suppressClick.current=true;
    const step=roomStep(dx);
    if(!cancel && rooms.length>1 && step) {
      setOpen(false);
      onSelect(neighbor(step),step);
    }
  }
  const preview = rooms.length>1 && roomStep(distance) ? neighbor(roomStep(distance)) : room;
  return <nav ref={nav} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpen(false);}} data-title-room={preview} className="folio-dial" aria-label="Room navigation" onKeyDown={e=>{
    if(open){
      if(e.key==="Escape"){
        e.preventDefault();setOpen(false);trigger.current?.focus();return;
      }
      const items=Array.from(nav.current?.querySelectorAll<HTMLButtonElement>(".room-options button")??[]);
      const i=items.indexOf(document.activeElement as HTMLButtonElement);
      const target=({ArrowDown:(i+1)%items.length,ArrowUp:(i+items.length-1)%items.length,Home:0,End:items.length-1} as Record<string,number>)[e.key];
      if(target!==undefined){e.preventDefault();items[target]?.focus();}
      return;
    }
    if(e.key==="ArrowDown"){e.preventDefault();setOpen(true);return;}
    if(rooms.length>1 && (e.key==="ArrowRight" || e.key==="ArrowLeft")){
      e.preventDefault();
      const step=e.key==="ArrowRight"?1:-1;
      onSelect(neighbor(step),step);
    }
    if(e.key==="Escape"){start.current=null;setDistance(0);}
  }}>
    <button className="dial-name" type="button" data-testid="library-room-switch" ref={trigger} aria-expanded={open} aria-controls={menuId} title="Choose a room" aria-label={names[room]+". Choose a room"}
      style={{"--pull":Math.max(-13,Math.min(13,distance/7))+"px"} as CSSProperties}
      onClick={e=>{
        if(e.detail && suppressClick.current){suppressClick.current=false;return;}
        setOpen(value=>!value);
      }}
      onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;suppressClick.current=false;start.current={id:e.pointerId,x:e.clientX};e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{if(start.current?.id===e.pointerId)setDistance(e.clientX-start.current.x);}}
      onPointerUp={e=>finish(e)} onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}>
      <span className="dial-caption" aria-live="polite"><span key={preview} className="dial-lettering">{wordmarks[preview]}</span></span>
      <ChevronDown className="room-caret" size={17} aria-hidden="true"/>
    </button>
    <div id={menuId} className="room-options" data-open={open} inert={!open} aria-hidden={!open}>
      {rooms.map(item=><button key={item} type="button" aria-current={item===room?"page":undefined}
        onClick={()=>{
          setOpen(false);trigger.current?.focus({preventScroll:true});
          if(item!==room)onSelect(item,Math.sign(rooms.indexOf(item)-rooms.indexOf(room)));
        }}>
        {names[item]}{item===room&&<Check size={15} aria-hidden="true"/>}
      </button>)}
      {onAddRooms && <button type="button" className="room-add" data-testid="library-room-add"
        onClick={()=>{setOpen(false);onAddRooms();}}>Add more rooms…</button>}
    </div>
  </nav>;
}
