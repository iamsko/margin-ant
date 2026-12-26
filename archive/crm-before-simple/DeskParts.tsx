import { useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowUpRight, Check, CheckCircle2, Circle, Clipboard, Clock3, Copy, FileText, Inbox, Mail, MessageSquareText, Phone, Plus, X } from "lucide-react";
import type { ActivityKind, CrmActivity, CrmDoc, CrmEntityType } from "./crmModel";
import type { EditorState } from "./Inspector";
import { byDue, gmail, labelForDate, localDate, phoneDigits, prettyDate, relatedName, stageUpdate, timeline } from "./deskModel";

export type DeskProps={
  doc: CrmDoc;
  update:(change:(d:CrmDoc)=>CrmDoc)=>void;
  edit:(editor:EditorState)=>void;
  notify:(s:string)=>void;
};
export type Notify = (text: string) => void;
export const quoteURL="https://northfrontierstudio.com/quote";

export async function copyText(value:string, notify:DeskProps["notify"]) {
  try{ await navigator.clipboard.writeText(value);notify("Copied to clipboard"); }
  catch{notify("Couldn’t copy. Select the text and copy it manually.");}
}
export async function openLink(url:string, notify:DeskProps["notify"]) {
  try{
    if(!url) throw Error();
    if(isTauri())await invoke("open_external_url",{url});
    else window.open(url,"_blank","noopener,noreferrer");
  }catch{notify("Couldn’t open the browser. Copy the address to use it directly.");}
}
export async function callNumber(phone: string, notify: Notify) {
  const number = phoneDigits(phone);
  if (!number) return;
  if (!isTauri()) { window.location.href = "tel:" + number; return; }
  try { await invoke("studio_call", { number }); }
  catch { notify("No calling app found. Copy the number instead."); }
}
export function Avatar({name}:{name:string}){
  const initials=name.trim().split(/\s+/).filter(s=>/[\p{L}\p{N}]/u.test(s)).slice(0,2).map(s=>s[0]).join("").toUpperCase();
  return <span className="nf-avatar" data-tone={Array.from(name).reduce((n,c)=>n+c.charCodeAt(0),0)%5} aria-hidden="true">{initials||"?"}</span>
}
export function Empty({title,details,children}:{title:string;details?:string;children?:ReactNode}){
  return <div className="nf-empty"><div className="nf-seal"><Inbox size={26} /></div><h3>{title}</h3>{details&&<p>{details}</p>}{children}</div>
}
export function ContactButtons({name,email,phone,requested=false,notify,lead=false}:{name:string;email:string;phone:string;requested?:boolean;notify:DeskProps["notify"];lead?:boolean}){
  const draft=gmail(email,"draft",lead?name:"",requested),thread=gmail(email,"thread"),number=phoneDigits(phone);
  const call=async()=>{
    if(!number)return;
    if(!isTauri()){window.location.href="tel:"+number;return;}
    try{await invoke("studio_call",{number});}
    catch{notify("No calling app available. Use the copy button beside the number.");}
  };
  if(!draft&&!number)return null;
  return <div className="nf-tools">
    {draft&&<button className="nf-btn main" title="Opens an editable draft in the studio Gmail account" onClick={()=>void openLink(draft,notify)}><Mail/>{requested?"Arrange call":lead?"Reply in Gmail":"Email"}<ArrowUpRight/></button>}
    {number&&<button className="nf-btn" title={"Open dialler for "+phone} onClick={()=>void call()}><Phone/>Call</button>}
    {thread&&<button className="nf-btn plain" title="Find exchanges with this address in Gmail" onClick={()=>void openLink(thread,notify)}><MessageSquareText/>Email history</button>}
  </div>
}
export function CopyField({title,value,notify}:{title:string;value:string;notify:DeskProps["notify"]}){
  if(!value)return null;
  return <div className="nf-fact"><dt>{title}</dt><dd>{value}<button className="nf-icon" aria-label={"Copy "+title.toLowerCase()} title={"Copy "+title.toLowerCase()} onClick={()=>void copyText(value,notify)}><Copy/></button></dd></div>
}
const activityIcons={call:Phone,email:Mail,meeting:Clock3,task:Clipboard,note:FileText};
export function setDone(doc:CrmDoc,a:CrmActivity):CrmDoc {
  const completed=a.status!=="completed";
  const contact=completed&&a.relatedType==="lead"&&a.relatedId&&(a.kind==="call"||a.kind==="email")&&doc.leads.some(l=>l.id===a.relatedId&&l.status==="new");
  return {...(contact?stageUpdate(doc,a.relatedId!,"in-process"):doc),activities:doc.activities.map(t=>t.id===a.id?{...t,status:completed?"completed":"planned",completedAt:completed?new Date().toISOString():undefined}:t)};
}
export function ActivityRow({a,desk,onOpen}:{a:CrmActivity;desk:DeskProps;onOpen?:(a:CrmActivity)=>void}){
  const {doc,update,edit}=desk,Icon=activityIcons[a.kind],name=relatedName(doc,a);
  const planned=a.status==="planned",late=planned&&!!a.dueDate&&a.dueDate<localDate();
  return <div className="nf-event" data-status={a.status}>
    <span className="nf-node"><Icon/></span>
    <button className="nf-event-text" onClick={()=>edit({kind:"activity",id:a.id})}><b>{a.title}</b>
      <small className={late?"nf-late":""}>{planned?(late?"Overdue · ":"")+(a.dueDate?prettyDate(a.dueDate)+(a.dueTime?" · "+a.dueTime:""):"To arrange"):a.status==="canceled"?"Canceled":"Completed · "+(a.completedAt?labelForDate(a.completedAt,true):prettyDate(a.dueDate||localDate(new Date(a.createdAt))))}{a.notes&&a.id.indexOf("call-")!==0?" · "+a.notes:""}</small>
    </button>
    {onOpen&&name&&<button className="nf-btn plain nf-related" onClick={()=>onOpen(a)}>{name}<ArrowUpRight/></button>}
    {a.status!=="canceled"&&<button className={"nf-btn "+(planned?"":"plain")} title={planned?"Mark completed":"Reopen follow-up"} aria-label={(planned?"Complete ":"Reopen ")+a.title} onClick={()=>update(d=>setDone(d,a))}>{planned?<><Circle/>Done</>:<CheckCircle2/>}</button>}
  </div>
}
export function ActivityPanel({desk,id,type,created}:{desk:DeskProps;id:string;type:CrmEntityType;created?:string}){
  const [logging,setLogging]=useState(false);
  const {doc,edit}=desk;
  const tasks=timeline(doc,type,id);
  const planned=tasks.filter(a=>a.status==="planned").sort(byDue);
  const past=tasks.filter(a=>a.status!=="planned").sort((a,b)=>(b.completedAt||b.createdAt).localeCompare(a.completedAt||a.createdAt));
  function launch(kind:ActivityKind,plan=false){
    setLogging(false);
    edit({kind:"activity",id:null,relatedType:type,relatedId:id,activityKind:kind,status:plan?"planned":"completed",title:plan?"Follow up":kind==="call"?"Phone call":kind==="email"?"Email sent":""});
  }
  return <div className="nf-history">
    <div className="nf-row"><h3>Activity</h3><div className="nf-tools"><button className="nf-btn plain" onClick={()=>setLogging(!logging)} aria-expanded={logging}>{logging?<X/>:<Plus/>}Log activity</button><button className="nf-btn" onClick={()=>launch("task",true)}><Clock3/>Follow up</button></div></div>
    {logging&&<div className="nf-tools nf-logger">{(["email","call","note","meeting"] as const).map((k,i)=><button className="nf-btn" key={k} onClick={()=>launch(k)}>{["Email sent","Call made","Note","Meeting"][i]}</button>)}</div>}
    {[...planned,...past].map(t=><ActivityRow key={t.id} a={t} desk={desk}/>)}
    {created&&<div className="nf-event"><span className="nf-node"><Check/></span><div className="nf-event-text"><b>Enquiry received</b><small>{labelForDate(created,true)}</small></div></div>}
    {!created&&!tasks.length&&<p className="nf-muted">No calls, emails or notes logged yet.</p>}
  </div>
}
