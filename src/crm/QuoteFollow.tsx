import {useEffect,useState,useCallback,useRef} from "react";
import {invoke,isTauri} from "@tauri-apps/api/core";
import type {CrmDoc} from "./crmModel";
import {gmail} from "./deskModel";
import {openLink} from "./DeskParts";
import "./quoteFollow.css";

export type Item={id:string;email:string;state:string;due:string;first:string|null;sent:string|null;callback:boolean;received:string};
type Queue={rows:Item[];checked:string|null;active:boolean};
export const ended=["stopped","sent","replied"];
export const labels:Record<string,string>={waiting:"Your reply needed",scheduled:"Scheduled",approved:"Approved",review:"Review before sending",sent:"Sent",replied:"Customer replied",stopped:"Stopped",check:"Check Gmail · paused",duplicate:"Duplicate · paused",claimed:"Check delivery · no retry"};
export const date=(s:string)=>new Date(s).toLocaleString("en-CA",{timeZone:"America/Toronto",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
export function useQuoteFollow(doc:CrmDoc|null){
 const [queue,set]=useState<Queue|null>(null),[error,fail]=useState(""),[busy,lock]=useState(false);
 const current=useRef(doc);current.current=doc;
 const version=useRef(0);
 const refresh=useCallback(async()=>{
  const d=current.current;if(!d||!isTauri())return;
  const n=++version.current;
  const seen=d.leads.filter(l=>l.source==="web").map(l=>l.id);
  const stop=d.leads.filter(l=>["converted","dead","recycled"].includes(l.status)||d.opportunities.some(o=>o.leadId===l.id)||
   d.activities.some(a=>a.relatedType==="lead"&&a.relatedId===l.id&&a.status!=="canceled"&&
    (a.kind==="meeting"||a.kind==="call"&&(a.status==="completed"||!!a.dueDate)||/opted out|do not contact|unsubscribe|declined/i.test(a.title)))).map(l=>l.id);
  try{
   const q=await invoke<Queue>("studio_follow",{action:"sync",data:{seen,stop}});
   if(!Array.isArray(q.rows))throw Error();
   if(n===version.current){set(q);fail("")}
  }catch{if(n===version.current)fail("Cloud sync failed. Changes may still be pending.")}
 },[]);
 useEffect(()=>{if(!doc)return;const timer=setTimeout(refresh,350);const interval=setInterval(refresh,45000);window.addEventListener("focus",refresh);return()=>{clearTimeout(timer);clearInterval(interval);window.removeEventListener("focus",refresh)}},[doc,refresh]);
 const act=async(id:string,action:"stop"|"approve")=>{
  lock(true);
  try{const ok=await invoke<boolean>("studio_follow",{action,data:{id}});await refresh();if(ok!==true)fail("No change. Check the latest conversation before continuing.")}
  catch{fail("Could not confirm this change. Refresh to verify.")}
  finally{lock(false)}
 };
 const count=queue?.rows.filter(r=>["waiting","review","check","duplicate","claimed"].includes(r.state)).length||0;
 return {queue,error,busy,act,refresh,count};
}
export function QuoteFollow({feed,doc,notify}:{feed:ReturnType<typeof useQuoteFollow>;doc:CrmDoc;notify:(text:string)=>void}){
 const {queue:q,busy,error,act,refresh}=feed;
 const [history,show]=useState(false);
 const rows=q?.rows.filter(r=>history===ended.includes(r.state))||[];
 const fresh=q?.checked&&Date.now()-Date.parse(q.checked)<1200000;
 return <section className="qfollow">
 <div className="nf-row"><strong>Quote emails</strong><button className="nf-btn plain" onClick={()=>void refresh()}>Refresh</button></div>
 <small role="status">{error||(!q?"Waiting for desktop sync":!q.active?"Sending paused":fresh?"Cloud connected":"Check cloud sync")}{q?.checked&&" · Last check "+date(q.checked)+" ET"}</small>
 <div className="nf-filters">{["Open","Finished"].map((t,i)=><button key={t} aria-pressed={history===!!i} onClick={()=>show(!!i)}>{t}</button>)}</div>
 {q&&!rows.length&&<p>{history?"No completed follow-ups yet.":"No open quote emails."}</p>}
 {rows.map(r=>{
 const l=doc.leads.find(x=>x.id===r.id);
 const draft=gmail(r.email,"draft",l?.name||"there",r.callback);
 return <article key={r.id}><div className="nf-row"><b>{l?.company||l?.name||r.email}</b><strong>{labels[r.state]||"Paused"}</strong></div>
 <small>{r.email} · {r.first?"Personal reply "+date(r.first):"Received "+date(r.received)} ET</small>
 {["waiting","approved","scheduled","review"].includes(r.state)&&<p>{r.state==="waiting"?"Reply by ":"Follow-up due "}{date(r.due)} ET{r.callback?" · Call requested":""}</p>}
 {r.sent&&<p>Sent {date(r.sent)} ET</p>}
 {r.state==="review"&&<blockquote>Hi there,<br/><br/>Just checking in to see if you had any questions about your website project. I’d be happy to talk through your ideas whenever you’re ready.<br/><br/>North Frontier Studio</blockquote>}
 <div className="nf-tools">{r.state==="waiting"&&draft&&<button className="nf-btn main" onClick={()=>void openLink(draft,notify)}>Reply in Gmail</button>}
 <button className="nf-btn" onClick={()=>void openLink(gmail(r.email,"thread"),notify)}>Conversation</button>
 {r.state==="review"&&<button className="nf-btn main" disabled={busy||!!error||!l||!fresh||!q?.active} onClick={()=>void act(r.id,"approve")}>Approve follow-up</button>}
 {!history&&r.state!=="claimed"&&<button className="nf-btn" disabled={busy} onClick={()=>void act(r.id,"stop")}>{r.state==="review"?"Skip":"Stop follow-up"}</button>}</div></article>
 })}</section>
}
