import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import "../styles/library-room-switch.css";

export type LibraryRoom = "spaces" | "reading" | "calendar" | "focus" | "skills" | "agent";
export const ROOM_PREFERENCE = "folio.library.room";
export const ROOM_ORDER: readonly LibraryRoom[] = ["spaces", "calendar", "focus", "reading", "agent", "skills"];
/** Window events the command palette uses to steer the Spaces view. */
export const ROOM_OPEN = "marginant:room-open";
export const SETTINGS_OPEN = "marginant:settings-open";
export type EnabledRooms = Record<Exclude<LibraryRoom, "spaces">, boolean>;
/** Which optional rooms are turned on, as Settings › Mods left them. */
export function readEnabledRooms(): EnabledRooms {
  try {
    return {
      reading: localStorage.getItem("folio.reading-mod") === "on",
      agent: localStorage.getItem("folio.agent-mod") !== "off",
      // The calendar is on unless it was turned off.
      calendar: localStorage.getItem("folio.calendar-mod") !== "off",
      focus: localStorage.getItem("folio.focus-mod") !== "off",
      skills: localStorage.getItem("folio.skills-mod") !== "off",
    };
  } catch {
    return { reading: false, agent: true, calendar: true, focus: true, skills: true };
  }
}
export const ROOM_NAMES: Readonly<Record<LibraryRoom,string>> = {
  spaces: "Spaces", reading: "Reading Room", calendar: "Calendar", focus: "Focus",
  skills: "Skill Tree", agent: "Agent",
};
const names = ROOM_NAMES;
const wordmarks = {
  spaces: <>Spaces</>,
  reading: <>Reading <em>Room</em></>,
  calendar: <>Calen<em>dar</em></>,
  focus: <>Fo<em>cus</em></>,
  skills: <>Skill <em>Tree</em></>,
  agent: <>Ag<em>ent</em></>,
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
  const [open,setOpen] = useState(false);
  const menuId = useId();
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus({preventScroll:true});
    const outside=(e:globalThis.PointerEvent)=>{
      if(!nav.current?.contains(e.target as Node))setOpen(false);
    };
    document.addEventListener("pointerdown",outside,true);
    return ()=>document.removeEventListener("pointerdown",outside,true);
  },[open]);
  return <nav ref={nav} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpen(false);}} data-title-room={room} className="folio-dial" aria-label="Room navigation" onKeyDown={e=>{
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
  }}>
    <button className="dial-name" type="button" data-testid="library-room-switch" ref={trigger} aria-expanded={open} aria-controls={menuId} title="Choose a room" aria-label={names[room]+". Choose a room"}
      onClick={()=>setOpen(value=>!value)}>
      <span className="dial-caption" aria-live="polite"><span key={room} className="dial-lettering">{wordmarks[room]}</span></span>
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
