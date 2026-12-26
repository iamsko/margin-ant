// One "client" per customer, built on top of the stored CRM records.
// The saved file keeps its enquiries, contacts, businesses, deals and activities, so older data,
// the website inbox and the tests keep working. The screen only ever shows clients.
// Pure TypeScript: no React or Tauri imports, so it can be unit-tested directly.

import {
  contactFullName, convertLead, defaultStageProbability,
  type CrmActivity, type CrmDoc, type CrmEntityType, type CrmOpportunity, type OpportunityStage,
} from "./crmModel.ts";
import { brief, byDue } from "./deskModel.ts";

export type Stage = "new" | "talking" | "quoted" | "won" | "lost";
export const STAGES: readonly { id: Stage; label: string }[] = [
  { id: "new", label: "New" },
  { id: "talking", label: "Talking" },
  { id: "quoted", label: "Quoted" },
  { id: "won", label: "Won" },
  { id: "lost", label: "Lost" },
];
export const stageName = (s: Stage) => STAGES.find(x => x.id === s)!.label;
export const isOpen = (s: Stage) => s === "new" || s === "talking" || s === "quoted";

export type ClientRef = { type: CrmEntityType; id: string };
export type Brief = ReturnType<typeof brief>;

export interface Client {
  key: string;
  ref: ClientRef;
  /** Business name, or the person's name when there is no business. */
  name: string;
  /** The person's name when it differs from `name`. */
  person: string;
  email: string;
  phone: string;
  stage: Stage;
  amount: number;
  deal: CrmOpportunity | null;
  fromWebsite: boolean;
  createdAt: string;
  brief: Brief;
  next: CrmActivity | null;
  callRequested: boolean;
}

const plainBrief = (other: string, website = ""): Brief =>
  ({ service: "", budget: "", goals: "", industry: "", website, other });

function dealStage(stage: OpportunityStage): Stage {
  if (stage === "closed-won") return "won";
  if (stage === "closed-lost") return "lost";
  if (stage === "prospecting") return "new";
  if (stage === "qualification") return "talking";
  return "quoted";
}
const toDealStage: Record<Stage, OpportunityStage> = {
  new: "prospecting", talking: "qualification", quoted: "proposal", won: "closed-won", lost: "closed-lost",
};

/** Activities that belong to a client, including those on its deal, contact or business. */
function keysFor(doc: CrmDoc, ref: ClientRef): Set<string> {
  const keys = new Set([ref.type + ":" + ref.id]);
  const deals = doc.opportunities.filter(o =>
    ref.type === "lead" ? o.leadId === ref.id :
    ref.type === "contact" ? o.contactId === ref.id :
    ref.type === "account" ? o.accountId === ref.id : o.id === ref.id);
  for (const d of deals) {
    keys.add("opportunity:" + d.id);
    if (d.leadId) keys.add("lead:" + d.leadId);
    if (d.contactId) keys.add("contact:" + d.contactId);
  }
  return keys;
}
const related = (doc: CrmDoc, ref: ClientRef) => {
  const keys = keysFor(doc, ref);
  return doc.activities.filter(a => keys.has(a.relatedType + ":" + a.relatedId));
};
const nextOf = (acts: CrmActivity[]) => acts.filter(a => a.status === "planned").sort(byDue)[0] ?? null;

/** Everything logged for a client, newest first. */
export function historyFor(doc: CrmDoc, client: Pick<Client, "ref">): CrmActivity[] {
  const when = (a: CrmActivity) => a.completedAt || a.createdAt;
  return related(doc, client.ref).sort((a, b) => when(b).localeCompare(when(a)));
}

export function clientList(doc: CrmDoc): Client[] {
  const leadIds = new Set(doc.leads.map(l => l.id));
  const contactIds = new Set(doc.contacts.map(c => c.id));
  const accounts = new Map(doc.accounts.map(a => [a.id, a]));
  const clients: Client[] = [];
  const make = (ref: ClientRef, c: Omit<Client, "key" | "ref" | "next" | "callRequested">): Client => {
    const next = nextOf(related(doc, ref));
    return { key: ref.type + ":" + ref.id, ref, ...c, next, callRequested: !!next && next.kind === "call" && !next.dueDate };
  };

  for (const l of doc.leads) {
    const deal = doc.opportunities.find(o => o.leadId === l.id) ?? null;
    const stage: Stage = l.status === "dead" ? "lost"
      : l.status === "converted" ? (deal?.stage === "closed-won" ? "won" : deal?.stage === "closed-lost" ? "lost" : "quoted")
      : l.status === "new" ? "new" : "talking";
    clients.push(make({ type: "lead", id: l.id }, {
      name: l.company || l.name, person: l.company ? l.name : "", email: l.email, phone: l.phone,
      stage, amount: deal ? deal.amount : l.value, deal, fromWebsite: l.source === "web", createdAt: l.createdAt, brief: brief(l),
    }));
  }
  // Contacts made when an enquiry became a deal belong to that enquiry's client.
  const fromLead = (contactId: string) =>
    doc.opportunities.some(o => o.contactId === contactId && o.leadId && leadIds.has(o.leadId));
  for (const c of doc.contacts) {
    if (fromLead(c.id)) continue;
    const deal = doc.opportunities.filter(o => o.contactId === c.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
    const account = accounts.get(c.accountId ?? "");
    const full = contactFullName(c);
    clients.push(make({ type: "contact", id: c.id }, {
      name: account?.name || full, person: account ? full : "", email: c.email, phone: c.phone,
      stage: deal ? dealStage(deal.stage) : "talking", amount: deal?.amount ?? 0, deal, fromWebsite: false,
      createdAt: c.createdAt, brief: plainBrief(c.notes, account?.website),
    }));
  }
  for (const o of doc.opportunities) {
    if ((o.leadId && leadIds.has(o.leadId)) || (o.contactId && contactIds.has(o.contactId))) continue;
    const account = accounts.get(o.accountId ?? "");
    clients.push(make({ type: "opportunity", id: o.id }, {
      name: account?.name || o.name, person: "", email: account?.email ?? "", phone: account?.phone ?? "",
      stage: dealStage(o.stage), amount: o.amount, deal: o, fromWebsite: false, createdAt: o.createdAt,
      brief: plainBrief(o.notes, account?.website),
    }));
  }
  for (const a of doc.accounts) {
    if (doc.contacts.some(c => c.accountId === a.id) || doc.opportunities.some(o => o.accountId === a.id)) continue;
    clients.push(make({ type: "account", id: a.id }, {
      name: a.name, person: "", email: a.email, phone: a.phone, stage: "talking", amount: 0, deal: null,
      fromWebsite: false, createdAt: a.createdAt, brief: plainBrief(a.notes, a.website),
    }));
  }
  return clients.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const findClient = (doc: CrmDoc, ref: ClientRef) =>
  clientList(doc).find(c => c.ref.type === ref.type && c.ref.id === ref.id);

function patchDeal(doc: CrmDoc, id: string, patch: Partial<CrmOpportunity>, now: string): CrmDoc {
  return { ...doc, opportunities: doc.opportunities.map(o => o.id === id ? { ...o, ...patch, updatedAt: now } : o) };
}
function patchLead(doc: CrmDoc, id: string, patch: Partial<CrmDoc["leads"][number]>, now: string): CrmDoc {
  return { ...doc, leads: doc.leads.map(l => l.id === id ? { ...l, ...patch, updatedAt: now } : l) };
}
const moveDeal = (stage: OpportunityStage) => ({ stage, probability: defaultStageProbability(stage) });

/** Makes sure a client has a deal to carry its stage and amount. Returns the doc and the deal id. */
function ensureDeal(doc: CrmDoc, ref: ClientRef, nextId: () => string, now: string): { doc: CrmDoc; dealId: string } {
  const existing = findClient(doc, ref)?.deal;
  if (existing) return { doc, dealId: existing.id };
  if (ref.type === "lead") {
    const made = convertLead(doc, ref.id, nextId, now);
    if (!made) throw new Error("Couldn’t add a deal for this client");
    // The conversion leaves a log line; the client never sees the word "converted".
    const activities = made.doc.activities.filter(a => !(a.relatedId === made.opportunityId && a.title.startsWith("Converted lead")));
    return { doc: { ...made.doc, activities }, dealId: made.opportunityId };
  }
  const contact = ref.type === "contact" ? doc.contacts.find(c => c.id === ref.id) : undefined;
  const account = ref.type === "account" ? doc.accounts.find(a => a.id === ref.id) : doc.accounts.find(a => a.id === contact?.accountId);
  const dealId = nextId();
  const deal: CrmOpportunity = {
    id: dealId, name: account?.name || (contact ? contactFullName(contact) : "Deal"),
    accountId: account?.id ?? null, contactId: contact?.id ?? null, ...moveDeal("qualification"),
    amount: 0, closeDate: "", notes: "", createdAt: now, updatedAt: now,
  };
  return { doc: { ...doc, opportunities: [deal, ...doc.opportunities] }, dealId };
}

export function setStage(doc: CrmDoc, ref: ClientRef, stage: Stage, nextId: () => string, now = new Date().toISOString()): CrmDoc {
  const client = findClient(doc, ref);
  if (!client || client.stage === stage) return doc;
  if (ref.type === "lead") {
    if (stage === "new" || stage === "talking") return patchLead(doc, ref.id, { status: stage === "new" ? "new" : "in-process" }, now);
    if (stage === "lost") {
      const next = patchLead(doc, ref.id, { status: "dead" }, now);
      return client.deal ? patchDeal(next, client.deal.id, moveDeal("closed-lost"), now) : next;
    }
    const made = ensureDeal(doc, ref, nextId, now);
    const deal = made.doc.opportunities.find(o => o.id === made.dealId)!;
    const target: OpportunityStage = stage === "won" ? "closed-won"
      : deal.stage === "proposal" || deal.stage === "negotiation" ? deal.stage : "proposal";
    return patchDeal(patchLead(made.doc, ref.id, { status: "converted" }, now), made.dealId, moveDeal(target), now);
  }
  if (!client.deal && stage === "talking") return doc;
  const made = ensureDeal(doc, ref, nextId, now);
  return patchDeal(made.doc, made.dealId, moveDeal(toDealStage[stage]), now);
}

export function setAmount(doc: CrmDoc, ref: ClientRef, amount: number, nextId: () => string, now = new Date().toISOString()): CrmDoc {
  const value = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  const client = findClient(doc, ref);
  if (!client || client.amount === value) return doc;
  if (ref.type === "lead" && !client.deal) return patchLead(doc, ref.id, { value }, now);
  const made = ensureDeal(doc, ref, nextId, now);
  return patchDeal(made.doc, made.dealId, { amount: value }, now);
}

export function createClient(doc: CrmDoc, input: { name: string; reach: string; need: string }, nextId: () => string, now = new Date().toISOString()): CrmDoc {
  const name = input.name.trim();
  if (!name) throw new Error("A client needs a name");
  const reach = input.reach.trim();
  const email = reach.includes("@") ? reach : "";
  return {
    ...doc,
    leads: [{
      id: nextId(), name, company: "", email, phone: email ? "" : reach, source: "other", status: "new",
      value: 0, notes: input.need.trim(), createdAt: now, updatedAt: now,
    }, ...doc.leads],
  };
}

export type Details = { person: string; company: string; email: string; phone: string };

export function setDetails(doc: CrmDoc, ref: ClientRef, d: Details, now = new Date().toISOString(), nextId?: () => string): CrmDoc {
  const person = d.person.trim(), company = d.company.trim(), email = d.email.trim(), phone = d.phone.trim();
  const renameAccount = (x: CrmDoc, id: string | null | undefined) =>
    id && company ? { ...x, accounts: x.accounts.map(a => a.id === id ? { ...a, name: company, updatedAt: now } : a) } : x;
  if (ref.type === "lead") {
    const lead = doc.leads.find(l => l.id === ref.id);
    if (!lead) return doc;
    return patchLead(doc, ref.id, { name: person || company || lead.name, company: person ? company : "", email, phone }, now);
  }
  if (ref.type === "contact") {
    const c = doc.contacts.find(x => x.id === ref.id);
    if (!c) return doc;
    const [first, ...rest] = (person || contactFullName(c)).split(/\s+/);
    let accountId = c.accountId;
    let next = renameAccount(doc, accountId);
    if (!accountId && company && nextId) {
      accountId = nextId();
      next = { ...next, accounts: [{ id: accountId, name: company, industry: "", website: "", phone: "", email: "", city: "", status: "active", notes: "", createdAt: now, updatedAt: now }, ...next.accounts] };
    }
    return { ...next, contacts: next.contacts.map(x => x.id === c.id ? { ...x, firstName: first, lastName: rest.join(" "), accountId, email, phone, updatedAt: now } : x) };
  }
  if (ref.type === "opportunity") {
    const o = doc.opportunities.find(x => x.id === ref.id);
    if (!o) return doc;
    const next = patchDeal(doc, o.id, { name: company || person || o.name }, now);
    return { ...renameAccount(next, o.accountId), accounts: renameAccount(next, o.accountId).accounts.map(a => a.id === o.accountId ? { ...a, email, phone } : a) };
  }
  return { ...doc, accounts: doc.accounts.map(a => a.id === ref.id ? { ...a, name: company || person || a.name, email, phone, updatedAt: now } : a) };
}

export function addNote(doc: CrmDoc, ref: ClientRef, text: string, nextId: () => string, now = new Date().toISOString()): CrmDoc {
  const body = text.trim();
  if (!body) return doc;
  const note: CrmActivity = {
    id: nextId(), kind: "note", title: body.slice(0, 80), status: "completed", dueDate: now.slice(0, 10),
    completedAt: now, relatedType: ref.type, relatedId: ref.id, notes: body, createdAt: now,
  };
  return { ...doc, activities: [note, ...doc.activities] };
}

export type NextStep = { title: string; date: string; time: string };

/** Each client has one next step. Setting it again changes that step. */
export function setNext(doc: CrmDoc, ref: ClientRef, step: NextStep, nextId: () => string, now = new Date().toISOString()): CrmDoc {
  const title = step.title.trim() || "Follow up";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(step.date) ? step.date : "";
  const time = date && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(step.time) ? step.time : undefined;
  const current = nextOf(related(doc, ref));
  if (current) {
    return { ...doc, activities: doc.activities.map(a => {
      if (a.id !== current.id) return a;
      const { dueTime: _old, ...rest } = a;
      return { ...rest, title, dueDate: date, ...(time ? { dueTime: time } : {}) };
    }) };
  }
  const task: CrmActivity = {
    id: nextId(), kind: "task", title, status: "planned", dueDate: date, ...(time ? { dueTime: time } : {}),
    relatedType: ref.type, relatedId: ref.id, notes: "", createdAt: now,
  };
  return { ...doc, activities: [task, ...doc.activities] };
}

/** Removes a client with its deal, the contact and business made for that deal, and its log. */
export function deleteClient(doc: CrmDoc, client: Client): CrmDoc {
  const keys = keysFor(doc, client.ref);
  const leads = new Set<string>(), deals = new Set<string>(), contacts = new Set<string>(), accounts = new Set<string>();
  const { type, id } = client.ref;
  if (type === "lead") leads.add(id);
  if (type === "contact") contacts.add(id);
  if (type === "account") accounts.add(id);
  for (const o of doc.opportunities) {
    if (type === "lead" ? o.leadId === id : type === "contact" ? o.contactId === id : type === "opportunity" && o.id === id) deals.add(o.id);
  }
  const remainingDeals = doc.opportunities.filter(o => !deals.has(o.id));
  for (const o of doc.opportunities) {
    if (!deals.has(o.id)) continue;
    if (o.contactId && type === "lead" && !remainingDeals.some(r => r.contactId === o.contactId)) contacts.add(o.contactId);
    if (o.accountId) accounts.add(o.accountId);
  }
  for (const c of doc.contacts) if (contacts.has(c.id) && c.accountId) accounts.add(c.accountId);
  const remainingContacts = doc.contacts.filter(c => !contacts.has(c.id));
  for (const a of [...accounts]) {
    if (type === "account" && a === id) continue;
    if (remainingDeals.some(o => o.accountId === a) || remainingContacts.some(c => c.accountId === a)) accounts.delete(a);
  }
  return {
    ...doc,
    leads: doc.leads.filter(l => !leads.has(l.id)),
    opportunities: remainingDeals,
    contacts: remainingContacts,
    accounts: doc.accounts.filter(a => !accounts.has(a.id)),
    activities: doc.activities.filter(a => !keys.has(a.relatedType + ":" + a.relatedId)),
  };
}
