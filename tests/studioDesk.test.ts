import { test } from "node:test";
import assert from "node:assert/strict";
import { brief, byDue, gmail, phoneDigits, timeline } from "../src/crm/deskModel.ts";
import { convertLead, emptyCrm, readCrm } from "../src/crm/crmModel.ts";
import { importStudio, type StudioEvent } from "../src/crm/studioFeed.ts";

const event:StudioEvent={id:"example",seq:1,kind:"quote",received:"2026-12-19T12:30:00.000Z",answers:{
 name:"Jamie Lee",business:"Oak & Pine",email:"jamie+work@example.invalid",phone:"+1 (555) 555-0200",industry:"Landscaping",
 website:"",budget:"Not sure",service:"New site",goals:["Online estimates"],other:"Talk next week."
}};
const seed=()=>importStudio(emptyCrm(),[event,{...event,kind:"call",seq:2}]);

test("the budget, goals and notes appear separately even without a website",()=>{
 const l=seed().leads[0], b=brief(l);
 assert.deepEqual([b.budget,b.website,b.goals,b.other],["Not sure","","Online estimates","Talk next week."]);
 assert.equal(brief({...l,notes:"Plain notes"}).other,"Plain notes");
});
test("a call and log entries stay linked to a converted contact and deal after reopening",()=>{
 let n=0;
 const x=convertLead(seed(),event.id,()=>String(++n))!;
 assert.ok(x);
 const doc=readCrm(JSON.parse(JSON.stringify(x.doc)));
 assert.equal(convertLead(doc,event.id,()=>String(++n)),null);
 for(const [kind,id] of [["lead",event.id],["contact",x.contactId],["opportunity",x.opportunityId]] as const){
  assert.equal(timeline(doc,kind,id).length,2);
 }
 assert.equal(timeline(doc,"lead","not-matched").length,0);
});
test("follow-ups retain local time and completion time separately",()=>{
 const doc=seed(),a=doc.activities[0];
 const b={...a,dueDate:"2026-12-20",dueTime:"15:45",completedAt:"2026-12-21T17:20:00Z"};
 const rows=readCrm({...doc,activities:[b,{...b,id:"b",dueTime:"08:45"},{...b,id:"c",dueTime:"29:01"}]}).activities.sort(byDue);
 assert.deepEqual(rows.map(a=>a.dueTime),["08:45","15:45",undefined]);
 assert.equal(rows[0].completedAt,b.completedAt);
});
test("Gmail draft has exactly one recipient and leaves account selection to the desktop app",()=>{
 const email=event.answers.email;
 const url=new URL(gmail(email,"draft",event.answers.name,true));
 assert.equal(url.origin,"https://mail.google.com");
 assert.equal(url.searchParams.get("authuser"), null);
 assert.deepEqual(url.searchParams.getAll("to"),[email]);
 assert.match(url.searchParams.get("body")!,/Jamie/);
 assert.equal(gmail(email+",extra@example.invalid","draft"),"");
 assert.equal(gmail(email+"\nBcc:extra@example.invalid","thread"),"");
 assert.equal(phoneDigits(event.answers.phone),"+15555550200");
 assert.equal(phoneDigits("tel:1234567890,1"),"");
});
