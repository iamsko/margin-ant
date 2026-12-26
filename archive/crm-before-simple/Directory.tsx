import {QuoteFollow,type useQuoteFollow} from "./QuoteFollow";
import { useState } from "react";
import { ArrowLeft, Download, Pencil, Plus, Search } from "lucide-react";
import { contactFullName, exportAccountsCsv, type CrmActivity, type CrmDoc, type CrmEntityType } from "./crmModel";
import { ActivityPanel, ActivityRow, Avatar, ContactButtons, CopyField, Empty, type DeskProps } from "./DeskParts";
import { byDue, localDate, relatedName } from "./deskModel";

export type Target = {type:CrmEntityType;id:string};
function csv(doc:CrmDoc) {
  const href=URL.createObjectURL(new Blob([exportAccountsCsv(doc)],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=href;a.download="north-frontier-businesses.csv";a.click();
  window.setTimeout(()=>URL.revokeObjectURL(href),3000);
}
export function Directory({desk,target,open}:{desk:DeskProps;target:Target|null;open:(target:Target)=>void}){
  const {doc,edit,notify}=desk;
  const [group,setGroup]=useState<"contact"|"account">(target?.type==="account"?"account":"contact");
  const [search,setSearch]=useState("");
  const [expanded,setExpanded]=useState(!!target);
  const [chosen,setChosen]=useState(target?.id||"");
  const people=doc.contacts.map(c=>({...c,name:contactFullName(c),description:doc.accounts.find(a=>a.id===c.accountId)?.name||c.title,website:""}));
  const companies=doc.accounts.map(a=>({...a,description:[a.industry,a.city].filter(Boolean).join(" · ")}));
  const list=(group==="contact"?people:companies).filter(c=>[c.name,c.email,c.phone,c.description].join(" ").toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name));
  const current=list.find(c=>c.id===chosen)||list[0];
  const linked=group==="account"&&current?people.filter(c=>c.accountId===current.id):[];
  return <div className="nf-split" data-detail={!!current&&expanded}>
    <aside className="nf-list">
      <div className="nf-list-head"><label className="nf-search"><Search/><input aria-label="Search contacts" type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name, business or email"/></label>
        <div className="nf-filters"><button aria-pressed={group==="contact"} onClick={()=>setGroup("contact")}>People</button><button aria-pressed={group==="account"} onClick={()=>setGroup("account")}>Businesses</button></div>
      </div>
      <div className="nf-scroll nf-rows">
        {list.map(c=><button key={c.id} className="nf-enquiry" aria-current={current===c?"true":undefined} onClick={()=>{setChosen(c.id);setExpanded(true)}}><Avatar name={c.name}/><span className="nf-lines"><b>{c.name}</b><span className="nf-snippet">{c.description||c.email||c.phone}</span></span></button>)}
        {!list.length&&<Empty title={search?"No matches":"No saved contacts"} details={search?"Try another name or email.":"Create a deal from an enquiry or add your own contact."}/>}
      </div>
      <div className="nf-list-foot"><button className="nf-btn plain" onClick={()=>edit({kind:group,id:null})}><Plus/>{group==="account"?"New business":"New contact"}</button>{group==="account"&&!!companies.length&&<button className="nf-btn plain" onClick={()=>csv(doc)}><Download/>Export CSV</button>}</div>
    </aside>
    <section className="nf-scroll nf-detail" key={current?.id}>
      {current?<div className="nf-read">
        <div className="nf-row"><button className="nf-btn nf-back plain" onClick={()=>setExpanded(false)}><ArrowLeft/>Contacts</button><span className="nf-origin">{group==="account"?"Business":"Contact"}</span><button className="nf-btn" onClick={()=>edit({kind:group,id:current.id})}><Pencil/>Edit</button></div>
        <div className="nf-person"><Avatar name={current.name}/><div><h1>{current.name}</h1><p>{current.description}</p></div></div>
        <ContactButtons name={current.name} email={current.email} phone={current.phone} notify={notify}/>
        <dl className="nf-facts nf-contact">{(["email","phone","website"] as const).map((k,i)=><CopyField key={k} title={["Email","Phone","Website"][i]} value={current[k]} notify={notify}/>)}</dl>
        {!!linked.length&&<div className="nf-tools">{linked.map(c=><button key={c.id} className="nf-btn" onClick={()=>{setGroup("contact");setChosen(c.id);setSearch("")}}>{c.name}</button>)}</div>}
        {current.notes&&<details className="nf-notes"><summary>Notes</summary><p>{current.notes}</p></details>}
        {doc.leads.filter(l=>l.email&&l.email.toLowerCase()===current.email.toLowerCase()).map(l=><button className="nf-btn plain" key={l.id} onClick={()=>open({type:"lead",id:l.id})}>Open enquiry · {l.company||l.name}</button>)}
        <ActivityPanel desk={desk} type={group} id={current.id}/>
      </div>:<Empty title="Contacts" details="Your saved customer details and activity will appear here."/>}
    </section>
  </div>
}

export function FollowUps({feed,desk,open}:{feed:ReturnType<typeof useQuoteFollow>;desk:DeskProps;open:(target:Target)=>void}){
  const [filter,setFilter]=useState("Upcoming");
  const [query,setQuery]=useState("");
  const {doc,edit}=desk;
  const list=doc.activities.filter(a=>(filter==="History"?a.status!=="planned":a.status==="planned"&&(filter!=="Calls"||a.kind==="call"))&&[a.title,a.notes,relatedName(doc,a),a.kind].join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  const groups:Record<string,CrmActivity[]>={};
  const today=localDate();
  for(const a of list.sort(filter==="History"?(a,b)=>(b.completedAt||b.createdAt).localeCompare(a.completedAt||a.createdAt):byDue)){
    const label=filter==="History"?"Completed and canceled":!a.dueDate?"To arrange":a.dueDate<today?"Overdue":a.dueDate===today?"Today":"Upcoming";
    (groups[label]??=[]).push(a);
  }
  return <div className="nf-single nf-scroll"><div className="nf-sheet">
    <div className="nf-row"><h1>Follow-ups</h1><button className="nf-btn" onClick={()=>edit({kind:"activity",id:null,status:"completed",activityKind:"note"})}><Plus/>Log activity</button></div>
    <QuoteFollow feed={feed} doc={doc} notify={desk.notify}/><div className="nf-row"><strong>Manual tasks</strong></div><div className="nf-row nf-filter-row"><div className="nf-filters">{["Upcoming","Calls","History"].map(k=><button key={k} aria-pressed={k===filter} onClick={()=>setFilter(k)}>{k}</button>)}</div><label className="nf-search"><Search/><input aria-label="Search activities" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search activities"/></label></div>
    {!list.length&&<Empty title={query?"No matches":filter==="History"?"No history yet":"You’re caught up"} details={query?"Try a different name or topic.":"Log a conversation or plan your next follow-up."}/>}
    {Object.entries(groups).map(([title,rows])=><section key={title}><h3>{title}</h3>{rows.map(a=><ActivityRow key={a.id} desk={desk} a={a} onOpen={t=>{if(t.relatedId&&t.relatedType)open({id:t.relatedId,type:t.relatedType})}}/>)}</section>)}
  </div></div>
}
