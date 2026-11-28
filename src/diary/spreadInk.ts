import type { DiaryStroke } from "./diaryStore";

export const PAGE_WIDTH=600, PAGE_HEIGHT=800;
export type Point={x:number;y:number};
export type InkParts=[DiaryStroke[],DiaryStroke[]];
type Side=0|1;
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const rounded=(n:number)=>Math.round(n*100)/100;

export function projection(corners:DOMRect[],width:number,fallback:DOMRect){
  const [p,q,r,s]=corners;
  const flat=(x:number,y:number)=>({x:(x-fallback.left)/fallback.width*width,y:(y-fallback.top)/fallback.height*PAGE_HEIGHT});
  if(!p||!q||!r||!s)return flat;
  const dx=q.x-r.x,dy=q.y-r.y,ex=s.x-r.x,ey=s.y-r.y;
  const det=dx*ey-ex*dy;
  if(Math.abs(det)<.00001)return flat;
  const sx=p.x-q.x+r.x-s.x,sy=p.y-q.y+r.y-s.y;
  const g=(sx*ey-ex*sy)/det,h=(dx*sy-sx*dy)/det;
  const a=q.x-p.x+g*q.x,b=s.x-p.x+h*s.x,d=q.y-p.y+g*q.y,e=s.y-p.y+h*s.y;
  return (x:number,y:number)=>{
    const i=a-x*g,j=b-x*h,k=d-y*g,l=e-y*h,den=i*l-j*k;
    if(Math.abs(den)<.00001)return flat(x,y);
    return {x:((x-p.x)*l-j*(y-p.y))/den*width,y:(i*(y-p.y)-(x-p.x)*k)/den*PAGE_HEIGHT};
  };
}
const corners=(el:HTMLElement)=>Array.from(el.querySelectorAll<HTMLElement>(".diary-corner-point"),m=>m.getBoundingClientRect());
export function paperProjection(el:HTMLElement){
  const project=projection(corners(el),PAGE_WIDTH,el.getBoundingClientRect());
  return (x:number,y:number)=>{
    const p=project(x,y);
    return {x:Math.max(0,Math.min(PAGE_WIDTH,p.x)),y:Math.max(0,Math.min(PAGE_HEIGHT,p.y))};
  };
}
function segmentInside(a:Point,b:Point,left:number,right:number):[Point,Point]|null{
  const dx=b.x-a.x,dy=b.y-a.y;
  let enter=0,exit=1;
  for(const [direction,room] of [[-dx,a.x-left],[dx,right-a.x],[-dy,a.y],[dy,PAGE_HEIGHT-a.y]]){
    if(direction===0){if(room<0)return null;continue;}
    const t=room/direction;
    if(direction<0)enter=Math.max(enter,t);else exit=Math.min(exit,t);
    if(enter>=exit)return null;
  }
  const at=(t:number)=>({x:rounded(a.x+t*dx-left),y:rounded(a.y+t*dy)});
  return [at(enter),at(exit)];
}

export function beginSpreadInk(sheet:HTMLElement,start:Point,color:string,width:number){
  const side=Number(sheet.dataset.side) as Side;
  const book=sheet.closest<HTMLElement>(".db-book");
  const mobile=book?.closest(".db-stage")?.querySelector(".db-mobile-pages")?.getClientRects().length;
  const pages:Array<HTMLElement|null>=[null,null];
  pages[side]=sheet;
  if(book&&!mobile){
    const other=1-side;
    pages[other]=book.querySelector<HTMLElement>(`.diary-paper[data-tool="pen"][data-side="${other}"]`);
  }
  const left=pages[0],right=pages[1],spread=left&&right;
  const points=spread?[corners(left)[0],corners(right)[1],corners(right)[2],corners(left)[3]]:corners(sheet);
  const map=projection(points,spread?PAGE_WIDTH*2:PAGE_WIDTH,sheet.getBoundingClientRect());
  function project(p:Point){
    const at=map(p.x,p.y);
    return {...at,x:at.x+(spread?0:side*PAGE_WIDTH)};
  }
  const parts:InkParts=[[],[]];
  let prev=project(start);
  const current:[DiaryStroke|null,DiaryStroke|null]=[null,null];
  function append(sample:Point){
    const at=project(sample);
    if(distance(at,prev)<.4)return;
    for(const face of [0,1] as const){
      if(!pages[face])continue;
      const segment=segmentInside(prev,at,face*PAGE_WIDTH,(face+1)*PAGE_WIDTH);
      if(!segment){current[face]=null;continue;}
      const [from,to]=segment;
      if(distance(from,to)<.001)continue;
      let line=current[face];
      if(!line||distance(line.points[line.points.length-1],from)>.04){
        line={id:crypto.randomUUID(),color,width,points:[from]};parts[face].push(line);current[face]=line;
      }
      line.points.push(to);
    }
    prev=at;
  }
  function paint(clear=false){
    pages.forEach((el,index)=>el?.dispatchEvent(new CustomEvent("diary-ink-preview",{detail:clear?[]:[...parts[index]]})));
  }
  return {append,paint,parts};
}
