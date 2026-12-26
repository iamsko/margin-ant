import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyCrm,readCrm} from '../src/crm/crmModel.ts';
import {importStudio} from '../src/crm/studioFeed.ts';
const answers={name:'Alex',business:'Fixture',phone:'',email:'test@example.invalid',service:'Design',budget:'Ask',goals:['Save time'],other:'',website:'',industry:'Test'};
const quote={id:'sample',seq:10,received:new Date().toISOString(),kind:'quote' as const,answers};
const call={...quote,kind:'call' as const,seq:13};
test('offline catchup retains edits, links calls, survives reload and ignores retries',()=>{
 const doc=importStudio(emptyCrm(),[quote]);
 doc.leads[0].notes='My edits';
 const next=importStudio(readCrm(doc),[quote,call]);
 assert.equal(next.leads.length,1);assert.equal(next.leads[0].notes,'My edits');
 assert.equal(next.activities.length,1);assert.equal(next.activities[0].relatedId,quote.id);
 assert.equal(next.activities[0].status,'planned');assert.equal(readCrm(next).studioCursor,13);
 assert.equal(importStudio(next,[quote,call]),next);
});
test('old events never re-create removed leads',()=>{
 const doc=importStudio(emptyCrm(),[quote]);
 const next=importStudio({...doc,leads:[]},[quote,call]);
 assert.equal(next.leads.length,0);assert.equal(next.activities[0].relatedId,null);
});
