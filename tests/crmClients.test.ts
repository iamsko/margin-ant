import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyCrm, type CrmDoc } from "../src/crm/crmModel.ts";
import {
  addNote, clientList, createClient, deleteClient, findClient, historyFor, setAmount, setDetails, setNext, setStage,
} from "../src/crm/clientModel.ts";

let n = 0;
const id = () => "id" + ++n;
const at = "2026-12-19T12:00:00.000Z";

function withLead(status: CrmDoc["leads"][number]["status"] = "new"): CrmDoc {
  return {
    ...emptyCrm(),
    leads: [{ id: "L", name: "Jordan Lee", company: "Lee Plumbing", email: "j@lee.ca", phone: "647 555 0123",
      source: "web", status, value: 0, notes: "", createdAt: at, updatedAt: at }],
  };
}

test("an enquiry is one client, and stays one client after it gets a deal", () => {
  let doc = withLead();
  assert.equal(clientList(doc).length, 1);
  assert.equal(clientList(doc)[0].stage, "new");
  doc = setStage(doc, { type: "lead", id: "L" }, "quoted", id, at);
  const list = clientList(doc);
  assert.equal(list.length, 1, "the contact and business made for the deal are not shown twice");
  assert.equal(list[0].stage, "quoted");
  assert.equal(list[0].name, "Lee Plumbing");
  assert.equal(list[0].person, "Jordan Lee");
});

test("stages move forward and back without losing the deal", () => {
  const ref = { type: "lead", id: "L" } as const;
  let doc = setStage(withLead(), ref, "won", id, at);
  assert.equal(findClient(doc, ref)!.stage, "won");
  doc = setStage(doc, ref, "talking", id, at);
  assert.equal(findClient(doc, ref)!.stage, "talking");
  assert.equal(doc.opportunities.length, 1);
  doc = setStage(doc, ref, "quoted", id, at);
  assert.equal(findClient(doc, ref)!.stage, "quoted");
  assert.equal(doc.opportunities.length, 1, "no second deal");
  doc = setStage(doc, ref, "lost", id, at);
  assert.equal(findClient(doc, ref)!.stage, "lost");
  doc = setStage(doc, ref, "new", id, at);
  assert.equal(findClient(doc, ref)!.stage, "new");
});

test("old enquiry states map onto the five simple stages", () => {
  assert.equal(clientList(withLead("in-process"))[0].stage, "talking");
  assert.equal(clientList(withLead("recycled"))[0].stage, "talking");
  assert.equal(clientList(withLead("dead"))[0].stage, "lost");
});

test("a saved contact with no enquiry still shows as a client", () => {
  const doc: CrmDoc = {
    ...emptyCrm(),
    accounts: [{ id: "A", name: "Maple Bakery", industry: "", website: "", phone: "", email: "", city: "", status: "active", notes: "", createdAt: at, updatedAt: at }],
    contacts: [{ id: "C", firstName: "Ana", lastName: "Silva", title: "", accountId: "A", email: "ana@m.ca", phone: "", notes: "", createdAt: at, updatedAt: at }],
    opportunities: [{ id: "O", name: "Bakery site", accountId: "A", contactId: "C", stage: "proposal", amount: 4200, probability: 50, closeDate: "", notes: "", createdAt: at, updatedAt: at }],
  };
  const list = clientList(doc);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].name, list[0].person, list[0].stage, list[0].amount], ["Maple Bakery", "Ana Silva", "quoted", 4200]);
});

test("a new client needs only a name; email or phone goes to the right field", () => {
  let doc = createClient(emptyCrm(), { name: "Sam Ortiz", reach: "sam@mail.com", need: "Logo" }, id, at);
  doc = createClient(doc, { name: "Kim", reach: "416 555 0000", need: "" }, id, at);
  const [kim, sam] = clientList(doc);
  assert.equal(sam.email, "sam@mail.com");
  assert.equal(sam.brief.other, "Logo");
  assert.equal(kim.phone, "416 555 0000");
  assert.equal(kim.stage, "new");
  assert.throws(() => createClient(doc, { name: " ", reach: "", need: "" }, id, at));
});

test("amount is kept on the enquiry until there is a deal, then on the deal", () => {
  const ref = { type: "lead", id: "L" } as const;
  let doc = setAmount(withLead(), ref, 3000, id, at);
  assert.equal(findClient(doc, ref)!.amount, 3000);
  doc = setStage(doc, ref, "quoted", id, at);
  assert.equal(findClient(doc, ref)!.amount, 3000);
  doc = setAmount(doc, ref, 5000, id, at);
  assert.equal(findClient(doc, ref)!.amount, 5000);
  assert.equal(doc.opportunities[0].amount, 5000);
});

test("one next step per client: setting it again changes it instead of adding another", () => {
  const ref = { type: "lead", id: "L" } as const;
  let doc = setNext(withLead(), ref, { title: "Call back", date: "2026-12-20", time: "14:00" }, id, at);
  doc = setNext(doc, ref, { title: "Send quote", date: "2026-12-21", time: "" }, id, at);
  const next = findClient(doc, ref)!.next!;
  assert.equal(next.title, "Send quote");
  assert.equal(next.dueDate, "2026-12-21");
  assert.equal(next.dueTime, undefined);
  assert.equal(doc.activities.filter(a => a.status === "planned").length, 1);
});

test("a requested call from the website is the client's next step", () => {
  const doc: CrmDoc = { ...withLead(), activities: [{ id: "call-1", kind: "call", title: "Call requested", status: "planned", dueDate: "", relatedType: "lead", relatedId: "L", notes: "", createdAt: at }] };
  const c = findClient(doc, { type: "lead", id: "L" })!;
  assert.equal(c.next?.id, "call-1");
  assert.equal(c.callRequested, true);
});

test("notes land in the client's history, newest first, and follow the deal", () => {
  const ref = { type: "lead", id: "L" } as const;
  let doc = addNote(withLead(), ref, "Likes blue", id, "2026-12-19T10:00:00.000Z");
  doc = setStage(doc, ref, "quoted", id, at);
  doc = addNote(doc, ref, "Sent quote", id, "2026-12-19T13:00:00.000Z");
  const titles = historyFor(doc, findClient(doc, ref)!).map(a => a.notes || a.title);
  assert.equal(titles[0], "Sent quote");
  assert.ok(titles.includes("Likes blue"));
  assert.equal(addNote(doc, ref, "   ", id, at), doc, "blank note is ignored");
});

test("editing details updates the person, phone and business name", () => {
  const ref = { type: "lead", id: "L" } as const;
  const doc = setDetails(withLead(), ref, { person: "Jordan K Lee", company: "Lee & Sons", email: "a@b.ca", phone: "1" }, at);
  const c = findClient(doc, ref)!;
  assert.deepEqual([c.person, c.name, c.email, c.phone], ["Jordan K Lee", "Lee & Sons", "a@b.ca", "1"]);
});

test("deleting a client removes its deal and the records made for it", () => {
  const ref = { type: "lead", id: "L" } as const;
  let doc = setStage(withLead(), ref, "quoted", id, at);
  doc = deleteClient(doc, findClient(doc, ref)!);
  assert.equal(clientList(doc).length, 0);
  assert.equal(doc.opportunities.length, 0);
  assert.equal(doc.contacts.length, 0);
});
