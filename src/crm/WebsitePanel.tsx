import { useState, type KeyboardEvent } from "react";
import { Globe2, RefreshCw } from "lucide-react";
import type { StudioDay, useStudioCounts } from "./useStudioCounts";
import "./website-panel.css";

const dateLabel = new Intl.DateTimeFormat("en-US", { month:"short", day:"numeric", timeZone:"UTC" });
const weekday = new Intl.DateTimeFormat("en-US", { weekday:"short", timeZone:"UTC" });
const clock = new Intl.DateTimeFormat("en-US", { hour:"numeric", minute:"2-digit", timeZone:"America/Toronto" });
const compact = new Intl.NumberFormat("en-US", { notation:"compact", maximumFractionDigits:1 });
const short = (n:number) => n < 1000 ? String(n) : compact.format(n);
const format = (n:number) => n.toLocaleString("en-US");
const pages = [["home","Home"],["work","Work"],["about","About"],["quote","Quote"]] as const;
const quoteSteps = [["quote","Quote page views"],["starts","Forms started"],["saved","Requests sent"]] as const;
type Field = Exclude<keyof StudioDay,"day"|"reported">;

function WeekChart({week, chosen, select}:{
  week:StudioDay[];
  chosen?:StudioDay;
  select:(day:string|null)=>void;
}) {
  const peak = Math.max(...week.map(d=>d.views),1);
  const steps = Math.min(peak,4);
  const magnitude = 10 ** Math.floor(Math.log10(peak / steps));
  const tick = [1,1.5,2,2.5,3,4,5,6,8,10]
    .map(n=>n*magnitude)
    .find(n=>Number.isInteger(n)&&n*steps>=peak) ?? Math.ceil(peak/steps);
  const ceiling = steps * tick;
  const move = (event:KeyboardEvent<HTMLButtonElement>, i:number) => {
    const target = {ArrowLeft:i-1, ArrowRight:i+1, Home:0, End:6}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const index = Math.max(0,Math.min(6,target));
    select(week[index].day);
    event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
  };
  return <div className="nf-site-plot" role="group" aria-label="Daily page views">
    <div className="nf-site-grid" aria-hidden="true">
      {Array.from({length:steps+1},(_,i)=>
        <span key={i} style={{bottom:(i/steps*100)+"%"}}><b>{short(i*tick)}</b></span>
      )}
    </div>
    {week.map((entry,i)=>{
      const active = chosen?.day===entry.day;
      const date = Date.parse(entry.day);
      const name = weekday.format(date)+", "+dateLabel.format(date);
      const desc = name+" · "+(entry.reported?format(entry.views)+(entry.views===1?" page view":" page views"):"No report");
      return <button key={entry.day} type="button" className="nf-site-day" title={desc}
        aria-pressed={active} data-missing={!entry.reported} aria-label={desc} onKeyDown={event=>move(event,i)}
        onClick={()=>select(active?null:entry.day)}>
        <span className="nf-site-value" data-zero={entry.views===0}
          style={{height:(entry.views/ceiling*100)+"%"}}>
          <b>{entry.reported?short(entry.views):"–"}</b>
        </span>
        <span className="nf-site-date">{weekday.format(date)}<b>{entry.day.slice(8)}</b></span>
      </button>;
    })}
  </div>;
}

export function WebsitePanel({counts}:{counts:ReturnType<typeof useStudioCounts>}) {
  const {week,loading,error,lastSync,refresh}=counts;
  const [selected,select] = useState<string|null>(null);
  const chosen = week.find(d=>d.day===selected);
  const recorded = chosen ? chosen.reported : week.some(d=>d.reported);
  const sum = (key:Field) => chosen ? chosen[key] : week.reduce((n,d)=>n+d[key],0);
  const total = sum("views");
  const period = chosen ? weekday.format(Date.parse(chosen.day))+", "+dateLabel.format(Date.parse(chosen.day))
    : week.length ? dateLabel.format(Date.parse(week[0].day))+" – "+dateLabel.format(Date.parse(week[6].day)) : "";
  const updated = lastSync ? clock.format(lastSync) : "";
  return <section className="nf-site" aria-label="Website traffic">
    <div className="nf-site-head">
      <strong><Globe2 size={16}/>northfrontierstudio.com</strong>
      <div>
        {updated&&<span role="status">{error?"Last update ":"Updated "}{updated} · Toronto</span>}
        <button type="button" className="nf-btn" disabled={loading} onClick={refresh}
          title="Refresh website counts" aria-label="Refresh website counts">
          <RefreshCw size={16}/><span>Refresh</span>
        </button>
      </div>
    </div>
    {week.length===0 ? (
      <div className="nf-site-status" role="status">
        <h3>{loading?"Checking website traffic…":"Website report unavailable"}</h3>
        {!loading&&<p>{error?.startsWith("Open the desktop")?error:"Check your connection and refresh from the studio PC."}</p>}
      </div>
    ) : <>
      {error&&<p role="status" className="nf-site-warning">Offline. Showing the last available counts.</p>}
      <div className="nf-site-report">
        <div className="nf-site-trend">
          <div className="nf-site-summary">
            <div aria-live="polite" aria-atomic="true">
              <strong>{recorded?format(total):"–"}</strong>
              <span>{total===1?"page view":"page views"}<small>{period}</small></span>
            </div>
            {chosen&&<button type="button" className="nf-btn" onClick={()=>select(null)}>All 7 days</button>}
          </div>
          <WeekChart week={week} chosen={chosen} select={select}/>
          <p>{!recorded?(chosen?"No report for this day.":"Waiting for the first website report."):"Select a day to see its page and quote totals."}</p>
        </div>
        <div className="nf-site-detail">
          <div>
            <h3>Views by page <small>{chosen?dateLabel.format(Date.parse(chosen.day)):"Last 7 days"}</small></h3>
            {pages.map(([key,label])=>{
              const n=sum(key);
              return <div key={key} className="nf-site-line">
                <span>{label}</span>
                <div aria-hidden="true"><span style={{width:(total?n/total*100:0)+"%"}}/></div>
                <b>{recorded?format(n):"–"}</b>
              </div>;
            })}
          </div>
          <div>
            <h3>Quote activity</h3>
            {quoteSteps.map(([key,label])=><div className="nf-site-step" key={key}>
              <span>{label}</span><b>{recorded?format(sum(key)):"–"}</b>
            </div>)}
          </div>
        </div>
      </div>
      <p className="nf-site-note">Views include repeat visits. A form start counts once the first step is complete.{week.some(d=>!d.reported)&&" A dash means there’s no report for that day."}</p>
    </>}
  </section>;
}
