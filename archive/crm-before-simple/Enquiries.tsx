import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, CirclePlus, Copy, FilePlus2, PanelRightOpen, Pencil, PhoneIncoming, Search, X } from "lucide-react";
import { brief, labelForDate, plannedFor, stageUpdate, statuses } from "./deskModel";
import type { CrmLead, LeadStatus } from "./crmModel";
import { ActivityPanel, Avatar, ContactButtons, copyText, CopyField, Empty, quoteURL, type DeskProps } from "./DeskParts";

type Scope="All"|"New"|"Calls"|"Archived";
const archived=(l:CrmLead)=>l.status==="dead";
export function Enquiries({desk,selection,select,onConvert,onPipeline,expanded,setExpanded,scope,filter}:{
  desk:DeskProps;selection:string;select:(id:string)=>void;onConvert:(id:string)=>void;onPipeline:()=>void;
  expanded:boolean;setExpanded:(flag:boolean)=>void;scope:Scope;filter:(scope:Scope)=>void;
}) {
  const {doc,edit,notify}=desk;
  const [query,setQuery]=useState("");
  const calls=useMemo(()=>new Set(doc.activities.filter(a=>a.kind==="call"&&a.status==="planned"&&a.relatedType==="lead").map(a=>a.relatedId)),[doc.activities]);
  const search=query.toLowerCase().trim();
  const records=useMemo(()=>doc.leads.filter(l=>{
    if(scope==="Archived"?!archived(l):scope==="Calls"?!calls.has(l.id):scope==="New"?l.status!=="new":archived(l))return false;
    return !search||[l.company,l.name,l.email,l.phone,l.notes].some(field=>field.toLowerCase().includes(search));
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),[doc.leads,calls,scope,search]);
  const lead=records.find(l=>l.id===selection)??records[0];
  useEffect(()=>{if(lead&&selection!==lead.id)select(lead.id)},[lead,selection,select]);
  const active=!!lead&&expanded;
  return <div className="nf-split" data-detail={active}>
    <aside className="nf-list" aria-label="Enquiries">
      <div className="nf-list-head">
        <label className="nf-search"><Search/><input type="search" placeholder="Search enquiries" aria-label="Search enquiries" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button className="nf-icon" aria-label="Clear search" onClick={()=>setQuery("")}><X/></button>}</label>
        <div className="nf-filters">{(["All","New","Calls","Archived"] as const).map(s=><button key={s} aria-pressed={scope===s} onClick={()=>filter(s)}>{s}</button>)}</div>
      </div>
      <div className="nf-scroll nf-rows">
        {records.map(l=>{
          const service=brief(l).service, call=calls.has(l.id);
          return <button className="nf-enquiry" key={l.id} aria-current={l===lead?"true":undefined} onClick={()=>{select(l.id);setExpanded(true)}}>
            <Avatar name={l.company||l.name}/>
            <span className="nf-lines">
              <span className="nf-line"><b>{l.company||l.name}</b><time dateTime={l.createdAt}>{labelForDate(l.createdAt)}</time></span>
              <span className="nf-snippet">{[l.company?l.name:"",service||l.email||l.phone].filter(Boolean).join(" · ")||"Manual enquiry"}</span>
              <span className="nf-line nf-tags"><span className="nf-state" data-status={l.status}>{statuses[l.status]}</span>{call&&<span className="nf-call"><PhoneIncoming/>Call requested</span>}</span>
            </span>
          </button>
        })}
        {!records.length&&<Empty title={search?"No matches":scope==="Calls"?"No calls pending":scope==="Archived"?"No archived enquiries":scope==="New"?"You’re caught up":"No enquiries yet"} details={scope==="All"&&!search?"New quote requests will appear here.":undefined}>
          {(scope!=="All"||search)?<button className="nf-btn" onClick={()=>{filter("All");setQuery("")}}>Show all enquiries</button>:<button className="nf-btn" onClick={()=>edit({kind:"lead",id:null})}><CirclePlus/>Add enquiry</button>}
        </Empty>}
      </div>
      <div className="nf-list-foot"><span>{records.length} {records.length===1?"enquiry":"enquiries"}</span><button className="nf-btn plain" title={quoteURL} onClick={()=>void copyText(quoteURL,notify)}><Copy/>Copy quote link</button></div>
    </aside>
    <section className="nf-detail nf-scroll" key={lead?.id} aria-label="Enquiry details">
      {lead?<LeadDetail desk={desk} lead={lead} back={()=>setExpanded(false)} onConvert={onConvert} onPipeline={onPipeline}/>:<Empty title="Enquiry details" details="Select an enquiry to see the request, reply or schedule a call."/>}
    </section>
  </div>
}
function LeadDetail({desk,lead:l,back,onConvert,onPipeline}:{desk:DeskProps;lead:CrmLead;back:()=>void;onConvert:(id:string)=>void;onPipeline:()=>void}){
  const {doc,edit,update,notify}=desk;
  const [confirm,setConfirm]=useState(false);
  const request=brief(l);
  const callback=plannedFor(doc,l.id,"lead").find(a=>a.kind==="call");
  return <div className="nf-read">
    <div className="nf-row nf-detail-tools">
      <button className="nf-btn plain nf-back" onClick={back}><ArrowLeft/>Inbox</button>
      <span className="nf-origin">{l.source==="web"?"Website quote":l.source.charAt(0).toUpperCase()+l.source.slice(1)} <span>·</span> {labelForDate(l.createdAt,true)}</span>
      <div className="nf-tools">
        {l.status==="converted"?<button className="nf-btn" onClick={onPipeline}>In pipeline<ChevronRight/></button>:<label className="nf-stage" data-status={l.status}>
          <select aria-label="Enquiry status" value={l.status} onChange={e=>{const s=e.target.value as LeadStatus;update(d=>stageUpdate(d,l.id,s));if(s==="dead")back();notify("Status updated to "+statuses[s]);}}>
            {Object.entries(statuses).filter(([s])=>s!=="converted").map(([s,n])=><option key={s} value={s}>{n}</option>)}
          </select><ChevronDown/></label>}
        <button className="nf-icon" aria-label="Edit enquiry" title="Edit enquiry" onClick={()=>edit({kind:"lead",id:l.id})}><Pencil/></button>
      </div>
    </div>
    <div className="nf-person"><Avatar name={l.company||l.name}/><div><h1>{l.company||l.name}</h1><p>{[l.company?l.name:"",request.industry].filter(Boolean).join(" · ")}</p></div></div>
    <ContactButtons name={l.name} email={l.email} phone={l.phone} requested={!!callback&&!callback.dueDate} notify={notify} lead/>
    <dl className="nf-facts nf-contact"><CopyField title="Email" value={l.email} notify={notify}/><CopyField title="Phone" value={l.phone} notify={notify}/></dl>
    {callback&&<div className="nf-callback"><PhoneIncoming/><span><b>{callback.dueDate?"Follow-up call":"Call requested"}</b><small>{callback.dueDate?labelForDate(callback.dueDate)+(callback.dueTime?" · "+callback.dueTime:""):"Agree on a time with "+l.name.split(" ")[0]+"."}</small></span>
      <button className="nf-btn" onClick={()=>edit({kind:"activity",id:callback.id})}>{callback.dueDate?"Edit call":"Set date"}<ChevronRight/></button></div>}
    <section className="nf-brief">
      <div className="nf-row"><h3>Project brief</h3>
        {l.status==="converted"?<button className="nf-btn plain" onClick={onPipeline}><PanelRightOpen/>View deals</button>:
          <button className="nf-btn plain" onClick={()=>setConfirm(!confirm)} aria-expanded={confirm}><FilePlus2/>Create deal</button>}</div>
      {confirm&&<div className="nf-confirm">Add this enquiry to your pipeline and create a linked contact?<div className="nf-tools"><button className="nf-btn main" onClick={()=>onConvert(l.id)}>Create deal</button><button className="nf-btn" onClick={()=>setConfirm(false)}>Cancel</button></div></div>}
      <dl className="nf-facts">
        {request.service&&<div className="nf-fact"><dt>Service</dt><dd>{request.service}</dd></div>}
        {request.budget&&<div className="nf-fact"><dt>Budget</dt><dd>{request.budget}</dd></div>}
        {request.website&&<CopyField title="Website" value={request.website} notify={notify}/>}
        {request.goals&&<div className="nf-fact span"><dt>Goals</dt><dd>{request.goals}</dd></div>}
        {request.other&&<div className="nf-fact span"><dt>Notes</dt><dd>{request.other}</dd></div>}
      </dl>
      {!request.service&&!request.other&&<button className="nf-btn plain" onClick={()=>edit({kind:"lead",id:l.id})}>Add project notes</button>}
    </section>
    <ActivityPanel key={l.id} desk={desk} type="lead" id={l.id} created={l.createdAt}/>
  </div>
}
