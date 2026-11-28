import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "./diaryBook.css";

interface BookProps {
  spreadIndex: number;
  onSpreadChange: (index: number) => boolean | void | Promise<boolean | void>;
  renderPage: (pageIndex: number, interactive: boolean) => ReactNode;
  disabled?: boolean;
  onSideChange?: (side:0|1)=>void;
}
type Turn = { from: number; to: number; direction: number };
const STRIPS = 12;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const editable = "input,textarea,select,button,[contenteditable=true],[role=textbox]";

export function DiaryBook({spreadIndex, onSpreadChange, renderPage, onSideChange, disabled=false}: BookProps) {
  const [resting, setResting] = useState(spreadIndex);
  const [turn, setTurn] = useState<Turn|null>(null);
  const [mobileSide, setMobileSide] = useState(0);
  const book = useRef<HTMLDivElement>(null);
  const segments = useRef<(HTMLDivElement|null)[]>([]);
  const frame = useRef(0);
  const progress = useRef(0);
  const active = useRef<Turn|null>(null);
  const gesture = useRef<{pointer:number;start:number;time:number;traveled:number}|null>(null);
  const callback = useRef(onSpreadChange);
  callback.current = onSpreadChange;

  function paint(fraction: number) {
    const leaf=active.current;
    progress.current=fraction;
    if(!leaf||!book.current)return;
    const step=book.current.clientWidth/(2*STRIPS);
    const dir=leaf.direction;
    const curl=Math.sin(Math.PI*fraction);
    let x=0,z=0;
    for(let i=0;i<STRIPS;i++){
      // Outer paper leads the fold; the section secured to the spine follows.
      const phase=(i+.5)/STRIPS;
      const angle=Math.PI*fraction + curl*(phase-.42)*1.65;
      const run=dir*step*Math.cos(angle), rise=step*Math.sin(angle);
      const segment=segments.current[i];
      if(segment){
        const startX=dir===1?x:x+run, startZ=dir===1?z:z+rise;
        segment.style.transform=`translate3d(${startX}px,0,${Math.max(.4,startZ+.5)}px) rotateY(${-dir*angle}rad)`;
        const shade=(at:number)=>String(.025+.15*Math.pow(Math.sin(Math.PI*fraction+curl*(at-.42)*1.65),2));
        segment.style.setProperty("--db-shade-start",shade((dir===1?i:i+1)/STRIPS));
        segment.style.setProperty("--db-shade-end",shade((dir===1?i+1:i)/STRIPS));
      }
      x+=run;z+=rise;
    }
  }
  function halt(){
    cancelAnimationFrame(frame.current);
    active.current=null;gesture.current=null;setTurn(null);
  }
  function start(to:number){
    const leaf={from:resting,to,direction:Math.sign(to-resting)};
    active.current=leaf;progress.current=0;setTurn(leaf);
    return leaf;
  }
  function settle(toEnd:boolean,notify:boolean){
    const leaf=active.current;
    if(!leaf)return;
    cancelAnimationFrame(frame.current);
    const from=progress.current, end=toEnd?1:0;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration=reduced?0:Math.max(95,570*Math.abs(end-from));
    let began:number|null=null;
    async function finish(){
      if(!leaf || active.current!==leaf)return;
      if(toEnd&&notify){
        let accepted:boolean|void;
        try{accepted=await callback.current(leaf.to);}catch{accepted=false;}
        if(active.current!==leaf)return;
        if(accepted===false){settle(false,false);return;}
      }
      if(toEnd)setResting(leaf.to);
      halt();
    }
    function tick(time:number){
      if(active.current!==leaf)return;
      began??=time;
      const t=duration?clamp((time-began)/duration):1;
      const eased=t*t*(3-2*t);
      paint(from+(end-from)*eased);
      if(t<1)frame.current=requestAnimationFrame(tick);
      else void finish();
    }
    frame.current=requestAnimationFrame(tick);
  }
  useLayoutEffect(()=>{
    // Choosing a spread in the index uses the same leaf as a hand turn.
    if(spreadIndex===resting){if(active.current)halt();return;}
    if(active.current?.to===spreadIndex)return;
    halt();start(spreadIndex);settle(true,false);
  },[spreadIndex,resting]);
  useLayoutEffect(()=>{
    paint(progress.current);
  },[turn]);
  useEffect(()=>{
    const el=book.current;
    const obs=new ResizeObserver(()=>paint(progress.current));
    if(el)obs.observe(el);
    return ()=>{obs.disconnect();cancelAnimationFrame(frame.current);active.current=null;};
  },[]);
  function flip(direction:number){
    if(disabled||active.current||resting+direction<0)return;
    start(resting+direction);settle(true,true);
  }
  function down(e:PointerEvent<HTMLButtonElement>,dir:number){
    if(disabled||active.current||resting+dir<0||e.button!==0||!e.isPrimary)return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current={pointer:e.pointerId,start:e.clientX,time:performance.now(),traveled:0};
    start(resting+dir);
  }
  function move(e:PointerEvent<HTMLButtonElement>){
    const g=gesture.current,leaf=active.current;
    if(!g||g.pointer!==e.pointerId||!leaf)return;
    const dx=(g.start-e.clientX)*leaf.direction;
    g.traveled=Math.max(g.traveled,Math.abs(dx));
    paint(clamp(dx/Math.max(1,(book.current?.clientWidth??1)*.68)));
  }
  function up(e:PointerEvent<HTMLButtonElement>,cancel=false){
    const g=gesture.current,leaf=active.current;
    if(!g||g.pointer!==e.pointerId||!leaf)return;
    gesture.current=null;
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    const distance=(g.start-e.clientX)*leaf.direction;
    const flick=distance>24 && distance/Math.max(1,performance.now()-g.time)>.45;
    settle(!cancel&&(g.traveled<5||progress.current>.24||flick),true);
  }
  const side=(index:number,face:number,live=false)=>renderPage(index*2+face,live);
  const dir=turn?.direction??1;
  return <section className="db-stage" aria-label="Sketchbook" tabIndex={0} data-mobile-side={mobileSide}
    onKeyDown={e=>{
      if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||(e.target as HTMLElement).closest(editable))return;
      if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();flip(e.key==="ArrowRight"?1:-1);}
    }}>
    <div className="db-mobile-pages" role="group" aria-label="Visible page">{([0,1] as const).map(i=>
      <button type="button" aria-pressed={mobileSide===i} key={i} onClick={()=>{setMobileSide(i);onSideChange?.(i);}}>{i===0?"Left":"Right"} · Page {resting*2+i+1}</button>)}</div>
    <div className="db-window"><div className="db-perspective"><div ref={book} className="db-book">
      <div className="db-cover" aria-hidden="true"/><div className="db-stack db-left" aria-hidden="true"/><div className="db-stack db-right" aria-hidden="true"/>
      <svg className="db-fore-edge" viewBox="0 0 1000 26" preserveAspectRatio="none" aria-hidden="true">
        <path fill="var(--db-edge)" d="M0 0 H1000 L995 15 Q832 19 632 16 Q527 13 500 25 Q473 13 368 16 Q168 19 5 15 Z"/>
        {Array.from({length:7},(_,i)=><path key={i} fill="none" stroke={i%2?"var(--db-paper)":"var(--db-edge-line)"}
          strokeWidth={i%2?.95:.65} d={`M ${i*.6} ${1+i*2} Q 153 ${5+i*2} 368 ${2+i*2} Q 473 ${i*2-1} 500 ${6+i*2.75} Q 527 ${i*2-1} 632 ${2+i*2} Q 847 ${5+i*2} ${1000-i*.6} ${1+i*2}`}/>)}
      </svg>
      {[0,1].map(face=><div key={face} className={"db-page "+(face?"db-right":"db-left")} data-face={face}>
        <div className="db-paper db-underpage" aria-hidden="true" inert>{side(Math.max(0,turn?.to??resting+(face?1:-1)),face)}</div>
        {!(turn&&face===(dir>0?1:0))&&<div className="db-paper db-current">{side(resting,face,!turn)}</div>}
        <i className="db-binding" aria-hidden="true"/>
      </div>)}
      <div className="db-spine" aria-hidden="true"/>
      {turn&&<div className="db-leaf" aria-hidden="true" inert>
        {Array.from({length:STRIPS},(_,i)=>{
          const front=dir>0?i:STRIPS-i-1,back=STRIPS-front-1;
          return <div className="db-strip" key={i} ref={el=>{segments.current[i]=el;}}>
            {[false,true].map(reverse=><div className={"db-face"+(reverse?" db-reverse":"")} key={String(reverse)}>
              <div className="db-facsimile" style={{"--db-offset":reverse?back:front} as CSSProperties}>
                {reverse?side(turn.to,dir>0?0:1):side(turn.from,dir>0?1:0)}
              </div>
            </div>)}
          </div>;
        })}
      </div>}
      {[-1,1].map(direction=><button key={direction} type="button" disabled={disabled||resting+direction<0} className={"db-corner "+(direction<0?"db-left":"db-right")}
        aria-label={direction<0?"Turn to previous spread":"Turn to next spread"} title="Drag the corner to turn the page"
        onPointerDown={e=>down(e,direction)} onPointerMove={move} onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)}
        onLostPointerCapture={e=>up(e,true)} onClick={e=>{if(e.detail===0)flip(direction);}}/>)}
    </div></div></div>
    <nav className="db-navigation" aria-label="Sketchbook pagination">
      <button type="button" onClick={()=>flip(-1)} disabled={disabled||!!turn||resting===0} aria-label="Previous spread"><ChevronLeft size={17}/></button>
      <span aria-live="polite">Pages {resting*2+1}–{resting*2+2}</span>
      <button type="button" onClick={()=>flip(1)} disabled={disabled||!!turn} aria-label="Next spread"><ChevronRight size={17}/></button>
    </nav>
  </section>;
}
