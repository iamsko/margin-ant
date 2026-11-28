import type { BookLocation, BookMark } from "./books";
import { printedPlace, restorePrintedPlace } from "./printPagination";

export type Place = BookLocation & {section:number;fraction:number;start?:number;end?:number;lineOffset?:number;rect?:number[];anchor?:string};
const finite = (value:unknown, fallback:number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
export function parsePlace(value:BookLocation | null): Place {
  const place:Place = {section:Math.max(0,Math.floor(finite(value?.section,0))), fraction:Math.max(0,Math.min(1,finite(value?.fraction,0)))};
  if (typeof value?.start === "number" && value.start >= 0) place.start = Math.floor(value.start);
  if (typeof value?.end === "number" && value.end >= (place.start ?? 0)) place.end = Math.floor(value.end);
  if (typeof value?.lineOffset === "number" && Number.isFinite(value.lineOffset)) place.lineOffset=value.lineOffset;
  if (Array.isArray(value?.rect) && value.rect.length === 4 && value.rect.every(n => typeof n === "number" && n >= 0 && n <= 1)) place.rect = value.rect as number[];
  if (typeof value?.anchor === "string") place.anchor = value.anchor;
  return place;
}
export function selectedText(root:HTMLElement): {start:number;end:number;quote:string}|null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const prior = range.cloneRange();
  prior.selectNodeContents(root); prior.setEnd(range.startContainer,range.startOffset);
  const start = prior.toString().length, text = range.toString();
  if (!text.trim()) return null;
  return {start,end:start + text.length,quote:excerpt(text,4000)};
}
export function excerpt(text:string,limit:number) {
  return text.slice(0,limit).replace(/[\uD800-\uDBFF]$/,"");
}

export function bookmarkPreview(root: HTMLElement, place: Place): string {
  const tidy = (text: string) => excerpt(text.replace(/\s+/g, " ").trim(), 140);
  if (place.fraction === 0 && !place.start) {
    const first = Array.from(root.querySelectorAll<HTMLElement>("p, li, blockquote, figcaption, td, pre"))
      .find(block => block.textContent?.trim());
    return tidy(first?.innerText || root.innerText);
  }
  if (place.start === undefined) return "";
  const caret = rangeAt(root, place.start, place.start);
  const block = caret?.startContainer.parentElement?.closest("p, li, blockquote, figcaption, td, pre");
  if (caret && block && root.contains(block)) {
    caret.setEnd(block, block.childNodes.length);
    const text = tidy(caret.toString());
    if (text) return text;
  }
  return tidy((root.textContent || "").slice(place.start));
}
export function samePlace(left:Place,right:Place):boolean {
  if(left.section!==right.section)return false;
  if(left.rect || right.rect)return !!left.rect && !!right.rect && left.rect.every((n,i)=>Math.abs(n-right.rect![i])<.0005);
  if(left.end!==undefined || right.end!==undefined)return left.start===right.start && left.end===right.end;
  if(left.anchor || right.anchor)return left.anchor===right.anchor;
  if(left.start!==undefined || right.start!==undefined)return left.start===right.start && (left.lineOffset===undefined || right.lineOffset===undefined || Math.abs(left.lineOffset-right.lineOffset)<=1);
  return Math.abs(left.fraction-right.fraction)<.0000001;
}
export function rangeAt(root:HTMLElement,start:number,end:number): Range | null {
  const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0, begun = false;
  for (let node=walker.nextNode();node;node=walker.nextNode()) {
    const length = (node as Text).length;
    if (!begun && start >= offset && start < offset + length) {range.setStart(node,start-offset);begun=true;}
    if (begun && end <= offset + length) {range.setEnd(node,Math.max(0,end-offset));return range;}
    offset += length;
  }
  if(start===end && start===offset){range.selectNodeContents(root);range.collapse(false);return range;}
  return null;
}
export function scrollPlace(container:HTMLElement,root:HTMLElement,place:Place) {
  if (restorePrintedPlace(root, place)) return;
  let bounds:DOMRect | undefined;
  if(place.anchor) bounds = Array.from(root.querySelectorAll<HTMLElement>("[data-reader-anchor]")).find(el=>el.dataset.readerAnchor===place.anchor)?.getBoundingClientRect();
  if(!bounds && !place.rect && place.start !== undefined) {
    const range=rangeAt(root,place.start,place.end ?? place.start);
    if(range) bounds=Array.from(range.getClientRects()).find(rect=>rect.height>0) ?? range.getBoundingClientRect();
  }
  if(bounds && bounds.height) {
    container.scrollTop += bounds.top - container.getBoundingClientRect().top - 25 - (place.end===undefined?place.lineOffset ?? 0:0);
    const box=container.getBoundingClientRect();
    if (bounds.left < box.left || bounds.left > box.right) container.scrollLeft += bounds.left - box.left - 25;
  } else if (place.rect) {
    const box=root.getBoundingClientRect(), outer=container.getBoundingClientRect();
    container.scrollTop += box.top - outer.top + box.height * place.rect[1] - 25;
    const left=box.left + box.width*place.rect[0];
    if(left < outer.left || left > outer.right) container.scrollLeft += left - outer.left - 25;
  } else container.scrollTop = Math.max(0,container.scrollHeight-container.clientHeight)*place.fraction;
}

export function visiblePlace(container:HTMLElement,root:HTMLElement,section:number): Place {
  const printed = printedPlace(root, section);
  if (printed) return printed;
  const max=container.scrollHeight-container.clientHeight;
  const result:Place={section,fraction:max>0?Math.max(0,Math.min(1,container.scrollTop/max)):0};
  if (!max || container.scrollTop < 2) return result;
  const bounds=container.getBoundingClientRect(), body=root.getBoundingClientRect();
  const caret = (document as Document & {caretRangeFromPoint?(x:number,y:number):Range|null}).caretRangeFromPoint;
  const hit=caret?.call(document,Math.max(body.left,bounds.left)+7,bounds.top+25);
  const line=hit?.getBoundingClientRect(),targetY=bounds.top+25;
  if (hit && line && line.height>0 && line.top<=targetY+2 && line.bottom>=targetY-2 && root.contains(hit.startContainer) && hit.startContainer.nodeType === Node.TEXT_NODE) {
    const preceding=hit.cloneRange();preceding.selectNodeContents(root);preceding.setEnd(hit.startContainer,hit.startOffset);
    result.start=preceding.toString().length;
    result.lineOffset=line.top-targetY;
  }
  return result;
}
export function paintMarks(root:HTMLElement,marks:BookMark[]) {
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const entries:Array<{text:Text;start:number}>=[];
  let offset=0;
  for (let n=walker.nextNode();n;n=walker.nextNode()) {entries.push({text:n as Text,start:offset});offset+=(n as Text).length;}
  const intervals=marks.filter(m=>m.kind==="highlight").map(m=>({...parsePlace(m.location),id:m.id,color:m.color})).filter(p=>!p.rect && p.start!==undefined && p.end!==undefined);
  const tabStops=new Set<string>();
  for (const {text,start} of entries) {
    const end=start+text.length;
    const matches=intervals.filter(p=>p.start!<end && p.end!>start);
    if (!matches.length) continue;
    const cut=[...new Set([start,end,...matches.flatMap(p=>[Math.max(start,p.start!),Math.min(end,p.end!)])])].sort((a,b)=>a-b);
    const fragment=document.createDocumentFragment();
    for(let i=1;i<cut.length;i++){
      const value=text.data.slice(cut[i-1]-start,cut[i]-start);
      const hits=matches.filter(p=>p.start!<=cut[i-1] && p.end!>=cut[i]);
      if(!hits.length) fragment.append(value);
      else {
        const mark=document.createElement("mark"),ids=hits.map(hit=>hit.id);
        mark.className="reader-ink";mark.dataset.color=hits[hits.length-1].color;
        mark.dataset.markIds=JSON.stringify(ids);mark.tabIndex=tabStops.has(mark.dataset.markIds)?-1:0;
        tabStops.add(mark.dataset.markIds);mark.setAttribute("role","button");
        const action=ids.length===1?"Edit highlight":"Edit overlapping highlights";
        mark.title=action;mark.setAttribute("aria-label",action+": "+excerpt(value,75));
        mark.textContent=value;fragment.append(mark);
      }
    }
    text.replaceWith(fragment);
  }
}
