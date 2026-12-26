import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FilePlus2, Layers, PenLine } from "lucide-react";
import { openBoard } from "../board/BoardHost";
import "./pane-create-menu.css";

type Props = {
  activeFolderId: string | null;
  folders: {id: string; name: string}[];
  canCreateFolder: boolean;
  onNote: (folderId: string) => void;
  onFolder: () => void;
};
type Anchor = { x: number; y: number; folderId: string | null; origin: HTMLElement | null };

// Right-clicking the notes list makes a note. Folders are made from the sidebar.
export function PaneCreateMenu({activeFolderId, folders, onNote}: Props) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function open(event: MouseEvent) {
      const el = event.target;
      if (!(el instanceof Element) || event.defaultPrevented || el.closest("input,textarea,[contenteditable=true],.pane-create-menu")) return;
      event.preventDefault();
      // Right-click only, and only inside the notes list.
      if (!el.closest(".notes-pane")) return;
      const row = el.closest<HTMLElement>("[data-create-folder]");
      const rect = el.getBoundingClientRect();
      const keyboard = !event.clientX && !event.clientY;
      setAnchor({x: keyboard ? rect.left : event.clientX, y: keyboard ? rect.bottom : event.clientY,
        folderId: row?.dataset.createFolder || activeFolderId, origin: document.activeElement as HTMLElement | null});
    }
    document.addEventListener("contextmenu", open);
    return () => { document.removeEventListener("contextmenu", open); };
  }, [activeFolderId]);
  useLayoutEffect(() => {
    if (!anchor || !panel.current) return;
    const el = panel.current;
    el.style.left = Math.max(4, Math.min(anchor.x, innerWidth-el.offsetWidth-4))+"px";
    el.style.top = Math.max(4, Math.min(anchor.y, innerHeight-el.offsetHeight-4))+"px";
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const close = () => setAnchor(null);
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {document.removeEventListener("pointerdown", outside, true);document.removeEventListener("focusin", outside);document.removeEventListener("scroll", close, true);window.removeEventListener("resize", close);window.removeEventListener("blur", close);};
  }, [anchor]);
  if (!anchor) return null;
  const folder = folders.find(item => item.id === anchor.folderId);
  return <div ref={panel} className="pane-create-menu" role="menu" aria-label="Create in workspace" onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{
    if(e.key==="Escape"){e.preventDefault();setAnchor(null);anchor.origin?.focus();return;}
    if(e.key==="ArrowDown" || e.key==="ArrowUp"){
      e.preventDefault();const items=Array.from(panel.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      if(items.length)items[(items.indexOf(document.activeElement as HTMLButtonElement)+(e.key==="ArrowDown"?1:-1)+items.length)%items.length].focus();
    }
  }}>
    {folder && <small>{folder.name}</small>}
    <button role="menuitem" disabled={!folder} onClick={()=>{setAnchor(null);if(folder)onNote(folder.id);}}><FilePlus2 size={16}/>New note</button>
    <button role="menuitem" onClick={()=>{setAnchor(null);openBoard({fresh:true});}}><PenLine size={16}/>New whiteboard</button>
    <button role="menuitem" onClick={()=>{setAnchor(null);openBoard({list:true});}}><Layers size={16}/>My whiteboards</button>
  </div>;
}
