import { contactFullName, type CrmActivity, type CrmDoc, type CrmEntityType, type CrmLead, type LeadStatus } from "./crmModel.ts";

export const statuses: Record<LeadStatus,string> = {
  new:"New", assigned:"Assigned", "in-process":"In touch", converted:"In pipeline", recycled:"Later", dead:"Archived"
};
export const localDate = (d = new Date()) =>
  [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n=>String(n).padStart(2,"0")).join("-");
export function byDue(a: CrmActivity, b: CrmActivity) {
  return (a.dueDate||"0000").localeCompare(b.dueDate||"0000") || (a.dueTime||"99:99").localeCompare(b.dueTime||"99:99") || b.createdAt.localeCompare(a.createdAt);
}
export function plannedFor(doc: CrmDoc, id: string, type: CrmEntityType) {
  return doc.activities.filter(a=>a.relatedId===id && a.relatedType===type && a.status==="planned").sort(byDue);
}
export function brief(lead: CrmLead) {
  const lines=lead.notes.trim().split(/\r?\n/);
  if(lead.source!=="web" || !lines[1]?.startsWith("Budget: ") || !lines[2]?.startsWith("Industry: "))
    return {service:"", budget:"", goals:"", industry:"", website:"", other:lead.notes};
  const [service, budget, industry, ...rest]=lines;
  const website=(rest[1]?.startsWith("Goals:")||/^(?:https?:\/\/|www\.)|^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(rest[0]||""))?rest.shift()||"":"";
  const goals=rest[0]?.startsWith("Goals:")?rest.shift()!.slice(6).trim():"";
  return {service, budget:budget.slice(8), industry:industry.slice(10), website, goals, other:rest.join("\n")};
}
export function relatedName(doc: CrmDoc, a: CrmActivity) {
  const id=a.relatedId;
  if(a.relatedType==="account")return doc.accounts.find(x=>x.id===id)?.name;
  if(a.relatedType==="contact"){const c=doc.contacts.find(x=>x.id===id);return c&&contactFullName(c);}
  if(a.relatedType==="opportunity")return doc.opportunities.find(x=>x.id===id)?.name;
  const lead=doc.leads.find(x=>x.id===id);
  return lead?.company||lead?.name;
}
export function phoneDigits(raw:string) {
  if(!/^\+?[\s\d.()-]+$/.test(raw.trim()))return "";
  const digits=raw.replace(/\D/g,"");
  return digits.length>=7&&digits.length<=15?(raw.trim().startsWith("+")?"+":"")+digits:"";
}
export function gmail(email:string, mode:"draft"|"thread", name="", requested=false) {
  const address=email.trim();
  if(!/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address))return "";
  const url=new URL("https://mail.google.com/mail/");
  if(mode==="thread")url.hash="search/"+encodeURIComponent("{from:"+address+" to:"+address+"}");
  else {
    const first=name.trim().split(/\s+/)[0];
    const hello=first && /^[\p{L}\p{M}’'-]{1,34}$/u.test(first)?"Hi "+first+",":"Hi,";
    const message=requested?"Thanks for requesting a call. What day and time would work for a 15-minute conversation about your project?":
      "Thanks for getting in touch. Before I put together your quote, what’s the most important thing you’d like your customers to be able to do on your website?";
    const params={view:"cm",fs:"1",to:address,su:requested?"Your call with North Frontier Studio":"Your project with North Frontier Studio",body:hello+"\n\n"+message+"\n\nNorth Frontier Studio"};
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
  }
  if(mode==="draft"&&!name&&!requested){
    url.searchParams.delete("su");
    url.searchParams.delete("body");
  }
  return url.toString().replace(/\+/g,"%20");
}
export function labelForDate(iso:string, showTime=false) {
  const date=new Date(iso.length===10?iso+"T12:00:00":iso);
  if(!Number.isFinite(+date))return "—";
  const today=localDate()===localDate(date);
  const day=date.toLocaleDateString(undefined,{month:"short",day:"numeric",year:new Date().getFullYear()===date.getFullYear()?undefined:"numeric"});
  const time=date.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
  return showTime?(today?"Today":day)+" · "+time : today && iso.length>10?time:day;
}
export function prettyDate(day:string) {
  if(!day)return "No date";
  return day===localDate()?"Today":labelForDate(day);
}
// Link history by the IDs created at conversion. Never join unrelated customers by display name.
export function timeline(doc:CrmDoc, type:CrmEntityType, id:string){
  const linked = doc.opportunities.filter(o=>type==="lead"?o.leadId===id:type==="contact"?o.contactId===id:type==="opportunity"&&o.id===id);
  const keys=new Set([type+":"+id]);
  for(const d of linked){
    keys.add("opportunity:"+d.id);
    if(d.leadId) keys.add("lead:"+d.leadId);
    if(d.contactId)keys.add("contact:"+d.contactId);
  }
  return doc.activities.filter(a=>keys.has(a.relatedType+":"+a.relatedId));
}
export function stageUpdate(doc:CrmDoc, id:string, status:LeadStatus):CrmDoc{
  const stamp=new Date().toISOString();
  return {...doc,leads:doc.leads.map(l=>l.id===id?{...l,status,updatedAt:stamp}:l)};
}
