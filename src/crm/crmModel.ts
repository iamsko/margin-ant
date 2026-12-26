// Local-first CRM data model inspired by EspoCRM:
// Accounts, Contacts, Leads (with one-click conversion), Opportunities (pipeline), and Activities.
// Pure TypeScript — no React or Tauri imports so it can be unit-tested directly.

export type AccountStatus = "active" | "prospect" | "partner" | "inactive";
export type LeadStatus = "new" | "assigned" | "in-process" | "converted" | "recycled" | "dead";
export type LeadSource = "web" | "referral" | "email" | "cold" | "event" | "other";
export type OpportunityStage =
  | "prospecting"
  | "qualification"
  | "proposal"
  | "negotiation"
  | "closed-won"
  | "closed-lost";
export type ActivityKind = "call" | "email" | "meeting" | "task" | "note";
export type ActivityStatus = "planned" | "completed" | "canceled";
export type CrmEntityType = "account" | "contact" | "lead" | "opportunity";

export interface CrmAccount {
  id: string;
  name: string;
  industry: string;
  website: string;
  phone: string;
  email: string;
  city: string;
  status: AccountStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmContact {
  id: string;
  firstName: string;
  lastName: string;
  title: string;
  accountId: string | null;
  email: string;
  phone: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmLead {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  source: LeadSource;
  status: LeadStatus;
  value: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmOpportunity {
  leadId?: string;
  id: string;
  name: string;
  accountId: string | null;
  contactId: string | null;
  stage: OpportunityStage;
  amount: number;
  probability: number;
  closeDate: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmActivity {
  id: string;
  kind: ActivityKind;
  title: string;
  status: ActivityStatus;
  dueDate: string;
  dueTime?: string;
  completedAt?: string;
  relatedType: CrmEntityType | null;
  relatedId: string | null;
  notes: string;
  createdAt: string;
}

export interface CrmDoc {
  studioCursor?: number;
  version: 1;
  accounts: CrmAccount[];
  contacts: CrmContact[];
  leads: CrmLead[];
  opportunities: CrmOpportunity[];
  activities: CrmActivity[];
}

export const ACCOUNT_STATUSES: readonly AccountStatus[] = [
  "active",
  "prospect",
  "partner",
  "inactive",
];

export const LEAD_STATUSES: readonly LeadStatus[] = [
  "new",
  "assigned",
  "in-process",
  "converted",
  "recycled",
  "dead",
];

export const LEAD_SOURCES: readonly LeadSource[] = [
  "web",
  "referral",
  "email",
  "cold",
  "event",
  "other",
];

export const OPPORTUNITY_STAGES: readonly {
  id: OpportunityStage;
  label: string;
  defaultProbability: number;
}[] = [
  { id: "prospecting", label: "Prospecting", defaultProbability: 10 },
  { id: "qualification", label: "Qualification", defaultProbability: 25 },
  { id: "proposal", label: "Proposal", defaultProbability: 50 },
  { id: "negotiation", label: "Negotiation", defaultProbability: 75 },
  { id: "closed-won", label: "Closed Won", defaultProbability: 100 },
  { id: "closed-lost", label: "Closed Lost", defaultProbability: 0 },
];

export const ACTIVITY_KINDS: readonly ActivityKind[] = ["call", "email", "meeting", "task", "note"];
export const ACTIVITY_STATUSES: readonly ActivityStatus[] = ["planned", "completed", "canceled"];

export function defaultStageProbability(stage: OpportunityStage): number {
  return OPPORTUNITY_STAGES.find((s) => s.id === stage)?.defaultProbability ?? 10;
}

export function stageLabel(stage: OpportunityStage): string {
  return OPPORTUNITY_STAGES.find((s) => s.id === stage)?.label ?? stage;
}

export function contactFullName(c: Pick<CrmContact, "firstName" | "lastName">): string {
  return `${c.firstName} ${c.lastName}`.trim() || "Unnamed contact";
}

export function emptyCrm(): CrmDoc {
  return {
    version: 1,
    accounts: [],
    contacts: [],
    leads: [],
    opportunities: [],
    activities: [],
  };
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback;

const STAGE_IDS = OPPORTUNITY_STAGES.map((s) => s.id);
const ENTITY_TYPES: readonly CrmEntityType[] = ["account", "contact", "lead", "opportunity"];

export function readCrm(raw: unknown): CrmDoc {
  if (!raw || typeof raw !== "object") return emptyCrm();
  const o = raw as Record<string, unknown>;
  const now = new Date().toISOString();

  const accounts: CrmAccount[] = Array.isArray(o.accounts)
    ? o.accounts
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => ({
          id: str(x.id),
          name: str(x.name),
          industry: str(x.industry),
          website: str(x.website),
          phone: str(x.phone),
          email: str(x.email),
          city: str(x.city),
          status: pick(x.status, ACCOUNT_STATUSES, "active"),
          notes: typeof x.notes === "string" ? x.notes : "",
          createdAt: str(x.createdAt) || now,
          updatedAt: str(x.updatedAt) || now,
        }))
        .filter((a) => a.id && a.name)
    : [];

  const contacts: CrmContact[] = Array.isArray(o.contacts)
    ? o.contacts
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => ({
          id: str(x.id),
          firstName: str(x.firstName),
          lastName: str(x.lastName),
          title: str(x.title),
          accountId: str(x.accountId) || null,
          email: str(x.email),
          phone: str(x.phone),
          notes: typeof x.notes === "string" ? x.notes : "",
          createdAt: str(x.createdAt) || now,
          updatedAt: str(x.updatedAt) || now,
        }))
        .filter((c) => c.id && (c.firstName || c.lastName))
    : [];

  const leads: CrmLead[] = Array.isArray(o.leads)
    ? o.leads
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => ({
          id: str(x.id),
          name: str(x.name),
          company: str(x.company),
          email: str(x.email),
          phone: str(x.phone),
          source: pick(x.source, LEAD_SOURCES, "other"),
          status: pick(x.status, LEAD_STATUSES, "new"),
          value: Math.max(0, num(x.value, 0)),
          notes: typeof x.notes === "string" ? x.notes : "",
          createdAt: str(x.createdAt) || now,
          updatedAt: str(x.updatedAt) || now,
        }))
        .filter((l) => l.id && l.name)
    : [];

  const opportunities: CrmOpportunity[] = Array.isArray(o.opportunities)
    ? o.opportunities
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const stage = pick(x.stage, STAGE_IDS, "prospecting");
          return {
            id: str(x.id),
            name: str(x.name),
            accountId: str(x.accountId) || null,
            contactId: str(x.contactId) || null,
            ...(str(x.leadId) ? {leadId:str(x.leadId)} : {}),
            stage,
            amount: Math.max(0, num(x.amount, 0)),
            probability: Math.min(100, Math.max(0, Math.round(num(x.probability, defaultStageProbability(stage))))),
            closeDate: str(x.closeDate),
            notes: typeof x.notes === "string" ? x.notes : "",
            createdAt: str(x.createdAt) || now,
            updatedAt: str(x.updatedAt) || now,
          };
        })
        .filter((d) => d.id && d.name)
    : [];

  const activities: CrmActivity[] = Array.isArray(o.activities)
    ? o.activities
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const relatedType =
            typeof x.relatedType === "string" &&
            (ENTITY_TYPES as readonly string[]).includes(x.relatedType)
              ? (x.relatedType as CrmEntityType)
              : null;
          return {
            id: str(x.id),
            kind: pick(x.kind, ACTIVITY_KINDS, "task"),
            title: str(x.title),
            status: pick(x.status, ACTIVITY_STATUSES, "planned"),
            dueDate: str(x.dueDate),
            ...(str(x.dueDate) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(str(x.dueTime)) ? {dueTime:str(x.dueTime)} : {}),
            ...(Number.isFinite(Date.parse(str(x.completedAt))) ? {completedAt:str(x.completedAt)} : {}),
            relatedType,
            relatedId: relatedType ? str(x.relatedId) || null : null,
            notes: typeof x.notes === "string" ? x.notes : "",
            createdAt: str(x.createdAt) || now,
          };
        })
        .filter((a) => a.id && a.title)
    : [];

  return { version: 1, accounts, contacts, leads, opportunities, activities, ...(typeof o.studioCursor === "number" && Number.isSafeInteger(o.studioCursor) && o.studioCursor > 0 ? {studioCursor:o.studioCursor} : {}) };
}

/** EspoCRM-style Lead conversion: turns a Lead into Account + Contact + Opportunity + Activity log. */
export function convertLead(
  doc: CrmDoc,
  leadId: string,
  nextId: () => string,
  now = new Date().toISOString()
): { doc: CrmDoc; accountId: string | null; contactId: string; opportunityId: string } | null {
  const lead = doc.leads.find((l) => l.id === leadId);
  if (!lead || lead.status === 'converted' || doc.opportunities.some(d=>d.leadId===leadId)) return null;

  let accountId: string | null = null;
  let accounts = doc.accounts;
  if (lead.company) {
    const existing = doc.accounts.find(
      (a) => a.name.toLowerCase() === lead.company.toLowerCase()
    );
    if (existing) {
      accountId = existing.id;
    } else {
      accountId = nextId();
      accounts = [
        {
          id: accountId,
          name: lead.company,
          industry: "",
          website: "",
          phone: lead.phone,
          email: lead.email,
          city: "",
          status: "prospect",
          notes: lead.notes,
          createdAt: now,
          updatedAt: now,
        },
        ...doc.accounts,
      ];
    }
  }

  const parts = lead.name.trim().split(/\s+/);
  const firstName = parts[0] || lead.name;
  const lastName = parts.slice(1).join(" ");
  const contactId = nextId();
  const contacts: CrmContact[] = [
    {
      id: contactId,
      firstName,
      lastName,
      title: "",
      accountId,
      email: lead.email,
      phone: lead.phone,
      notes: lead.notes,
      createdAt: now,
      updatedAt: now,
    },
    ...doc.contacts,
  ];

  const opportunityId = nextId();
  const opportunities: CrmOpportunity[] = [
    {
      id: opportunityId,
      leadId,
      name: lead.company ? `${lead.company} — ${lead.name}` : lead.name,
      accountId,
      contactId,
      stage: "qualification",
      amount: lead.value,
      probability: defaultStageProbability("qualification"),
      closeDate: "",
      notes: lead.notes,
      createdAt: now,
      updatedAt: now,
    },
    ...doc.opportunities,
  ];

  const leads = doc.leads.map((l) =>
    l.id === leadId ? { ...l, status: "converted" as const, updatedAt: now } : l
  );

  const activities: CrmActivity[] = [
    {
      id: nextId(),
      kind: "note",
      title: `Converted lead ${lead.name}`,
      status: "completed",
      dueDate: now.slice(0, 10),
      relatedType: "opportunity",
      relatedId: opportunityId,
      notes: lead.company ? `Created from ${lead.company} (${lead.source}).` : `Converted from ${lead.source} lead.`,
      createdAt: now,
    },
    ...doc.activities,
  ];

  return {
    doc: { ...doc, accounts, contacts, leads, opportunities, activities },
    accountId,
    contactId,
    opportunityId,
  };
}

export interface PipelineSummary {
  openCount: number;
  openTotal: number;
  weightedTotal: number;
  wonCount: number;
  wonTotal: number;
  lostCount: number;
  byStage: Record<OpportunityStage, { count: number; total: number }>;
}

export function pipelineSummary(doc: CrmDoc): PipelineSummary {
  const byStage = {} as Record<OpportunityStage, { count: number; total: number }>;
  for (const s of OPPORTUNITY_STAGES) {
    byStage[s.id] = { count: 0, total: 0 };
  }

  let openCount = 0;
  let openTotal = 0;
  let weightedTotal = 0;
  let wonCount = 0;
  let wonTotal = 0;
  let lostCount = 0;

  for (const opp of doc.opportunities) {
    byStage[opp.stage].count += 1;
    byStage[opp.stage].total += opp.amount;

    if (opp.stage === "closed-won") {
      wonCount += 1;
      wonTotal += opp.amount;
    } else if (opp.stage === "closed-lost") {
      lostCount += 1;
    } else {
      openCount += 1;
      openTotal += opp.amount;
      weightedTotal += Math.round((opp.amount * opp.probability) / 100);
    }
  }

  return { openCount, openTotal, weightedTotal, wonCount, wonTotal, lostCount, byStage };
}

export function formatMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "$0";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCsvCell(value: string | number): string {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportAccountsCsv(doc: CrmDoc): string {
  const rows = [
    ["Name", "Status", "Industry", "City", "Email", "Phone", "Website"],
    ...doc.accounts.map((a) => [a.name, a.status, a.industry, a.city, a.email, a.phone, a.website]),
  ];
  return rows.map((r) => r.map(formatCsvCell).join(",")).join("\n");
}
