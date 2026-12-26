import type { CrmDoc } from "./crmModel.ts";

export interface StudioEvent {
  seq: number;
  id: string;
  kind: "quote" | "call";
  received: string;
  answers: {
    name: string; business: string; phone: string; email: string;
    industry: string; website: string; service: string; budget: string;
    goals: string[]; other: string;
  };
}

type Arrival = Omit<StudioEvent, "answers">;
type Batch = { doc: CrmDoc; latest: Arrival | null };

function mergeStudio(doc: CrmDoc, events: readonly StudioEvent[]): Batch {
  if (!Array.isArray(events)) throw new Error("Invalid studio response");
  if (!events.length) return { doc, latest: null };

  let cursor = doc.studioCursor ?? 0;
  let latest: Arrival | null = null;
  const leads = [...doc.leads], activities = [...doc.activities];
  const leadIds = new Set(leads.map(l => l.id));
  const activityIds = new Set(activities.map(a => a.id));

  // Event numbers can have gaps. Process each page in order before moving the cursor.
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (!Number.isSafeInteger(e.seq) || e.seq <= 0) throw new Error("Invalid studio sequence");
    if (e.seq <= cursor) continue;
    const { seq, id, kind, received, answers: q } = e;
    if (typeof id !== "string" || !id || !["call", "quote"].includes(kind) ||
        typeof received !== "string" || !Number.isFinite(Date.parse(received)) ||
        typeof q?.email !== "string" || !q.email.trim()) throw new Error("Invalid studio event");

    const name = q.name?.trim() || q.business?.trim() || q.email;
    if (kind === "quote" && !leadIds.has(id)) {
      leads.unshift({
        id, name, company: q.business ?? "", email: q.email, phone: q.phone ?? "",
        status: "new", source: "web", value: 0, createdAt: received, updatedAt: received,
        notes: [
          q.service, q.budget && "Budget: " + q.budget, q.industry && "Industry: " + q.industry,
          q.website, q.goals?.length && "Goals: " + q.goals.join(", "), q.other,
        ].filter(Boolean).join("\n"),
      });
      leadIds.add(id);
      latest = { seq, id, kind, received };
    }
    if (kind === "call" && !activityIds.has("call-" + id)) {
      const exists = leadIds.has(id);
      activities.unshift({
        id: "call-" + id, kind: "call", title: "Arrange discovery call · " + (q.business || name),
        status: "planned", dueDate: "", relatedType: exists ? "lead" : null, relatedId: exists ? id : null,
        notes: [name, q.phone, q.email, q.service].filter(Boolean).join(" · "), createdAt: received,
      });
      activityIds.add("call-" + id);
      latest = { seq, id, kind, received };
    }
    cursor = seq;
  }
  if (cursor === (doc.studioCursor ?? 0)) return { doc, latest: null };
  return { doc: { ...doc, leads, activities, studioCursor: cursor }, latest };
}

export function importStudio(doc: CrmDoc, events: readonly StudioEvent[]): CrmDoc {
  return mergeStudio(doc, events).doc;
}

export interface StudioState {
  status: "connecting" | "live" | "offline" | "local" | "unsaved";
  lastChecked: number | null;
  syncing: boolean;
  latest: Arrival | null;
}

interface StudioOptions {
  cursor: () => number;
  pull: (after: number) => Promise<StudioEvent[]>;
  update: (change: (doc: CrmDoc) => CrmDoc) => void;
  flush: () => Promise<boolean>;
  hidden: () => boolean;
  publish: (patch: Partial<StudioState>) => void;
}

// Only one pending read at a time, including manual refreshes. The vault keeps
// the cursor in the same record as the imported data, so reopening can catch up.
export function watchStudioInbox({ cursor, pull, update, flush, hidden, publish }: StudioOptions) {
  const activeDelay = 5_000, backgroundDelay = 60_000;
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false, busy = false, savePending = false;
  let delay = activeDelay;

  function schedule(ms: number) {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(check, ms);
  }

  async function check() {
    if (stopped || busy) return;
    busy = true;
    publish({ syncing: true });
    let advanced = false;
    try {
      // A previous local write can still be recovered if the network drops.
      if (savePending) savePending = !(await flush());
      if (stopped) return;
      const events = await pull(cursor());
      if (stopped) return;

      // useModDocument applies this callback synchronously to the most recent
      // edit. Never replace the document captured at the start of the request.
      let latest: Arrival | null = null;
      update(current => {
        const batch = mergeStudio(current, events);
        advanced = batch.doc !== current;
        latest = batch.latest;
        return batch.doc;
      });
      if (latest) publish({ latest });
      if (advanced) savePending = !(await flush());
      if (stopped) return;
      delay = activeDelay;
      publish({ syncing: false, lastChecked: Date.now(), status: savePending ? "unsaved" : "live" });
      // Drain any remaining pages promptly, then resume the regular cadence.
      schedule(advanced && !savePending ? 0 : hidden() ? backgroundDelay : delay);
    } catch {
      if (stopped) return;
      publish({ syncing: false, status: "offline" });
      schedule(hidden() ? backgroundDelay : delay);
      delay = Math.min(backgroundDelay, delay * 2);
    } finally {
      busy = false;
    }
  }

  // Deferring the first pull also makes React Strict Mode's setup/cleanup safe.
  schedule(0);
  return {
    refresh: () => { if (!busy) schedule(0); },
    visibilityChanged: () => { if (!busy) schedule(hidden() ? backgroundDelay : 0); },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}
