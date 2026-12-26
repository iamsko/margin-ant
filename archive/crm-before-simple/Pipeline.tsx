import { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Pencil, Plus, Search } from "lucide-react";
import {
  OPPORTUNITY_STAGES, contactFullName, defaultStageProbability, formatMoney, stageLabel,
  type OpportunityStage,
} from "./crmModel";
import { labelForDate, prettyDate } from "./deskModel";
import { ActivityPanel, Avatar, ContactButtons, CopyField, Empty, type DeskProps } from "./DeskParts";
import "./pipeline.css";

const openStages = OPPORTUNITY_STAGES.filter(s => !s.id.startsWith("closed-"));
const outcome = (stage: OpportunityStage) =>
  stage === "closed-won" ? "Won" : stage === "closed-lost" ? "Lost" : "Open";

export function Pipeline({ desk, spotlight }: { desk: DeskProps; spotlight: string }) {
  const { doc, edit, update, notify } = desk;
  const initial = doc.opportunities.find(d => d.id === spotlight);
  const [chosen, choose] = useState(spotlight);
  const [scope, setScope] = useState(() => outcome(initial?.stage ?? "prospecting"));
  const [stage, setStage] = useState<OpportunityStage | null>(null);
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();

  const contacts = new Map(doc.contacts.map(c => [c.id, c]));
  const accounts = new Map(doc.accounts.map(a => [a.id, a]));
  const rows = doc.opportunities.map(deal => {
    const contact = contacts.get(deal.contactId ?? "");
    const account = accounts.get(deal.accountId ?? contact?.accountId ?? "");
    const name = contact ? contactFullName(contact) : "";
    const company = account?.name ?? "";
    const person = contact ?? account;
    return { deal, name, company, email: person?.email ?? "", phone: person?.phone ?? "" };
  }).filter(r => !search || [r.deal.name, r.name, r.company, r.email, r.phone, r.deal.notes]
    .some(field => field.toLowerCase().includes(search)));
  const inScope = rows.filter(r => outcome(r.deal.stage) === scope);
  const visible = inScope.filter(r => !stage || r.deal.stage === stage).sort((a, b) =>
    defaultStageProbability(a.deal.stage) - defaultStageProbability(b.deal.stage)
      || b.deal.updatedAt.localeCompare(a.deal.updatedAt));
  const current = visible.find(r => r.deal.id === chosen) ?? visible[0];
  const deal = current?.deal;
  const total = visible.reduce((sum, r) => sum + r.deal.amount, 0);
  const expanded = !!deal && chosen === deal.id;

  function move(next: OpportunityStage) {
    const now = new Date().toISOString();
    update(d => ({ ...d, opportunities: d.opportunities.map(o => o.id === deal.id
      ? { ...o, stage: next, probability: defaultStageProbability(next), updatedAt: now } : o) }));
    setScope(outcome(next));
    setStage(null);
    choose(deal.id);
    notify("Moved to " + stageLabel(next));
  }
  function add() {
    edit({ kind: "opportunity", id: null, defaultStage: stage ?? "prospecting" });
  }

  return <div className="nf-deals" data-open={expanded} data-empty={!deal}>
    <section className="nf-deals-list nf-scroll" aria-label="Sales pipeline">
      <div className="nf-deals-inner">
        <div className="nf-deals-controls">
          <h1>Pipeline</h1>
          <label className="nf-search"><Search/><input type="search" aria-label="Search deals"
            placeholder="Search deals" value={query} onChange={e => setQuery(e.target.value)}/></label>
        </div>
        <div className="nf-row nf-deals-totals">
          <div className="nf-filters">
            {(["Open", "Won", "Lost"] as const).map(s =>
              <button key={s} aria-pressed={scope === s} onClick={() => {
                setScope(s); setStage(null); choose("");
              }}>{s}</button>)}
          </div>
          <b>{formatMoney(total)} USD</b>
        </div>
        {scope === "Open" && <div className="nf-deals-steps" role="group" aria-label="Filter by stage">
          {openStages.map(s => {
            const matches = inScope.filter(r => r.deal.stage === s.id);
            return <button key={s.id} aria-pressed={stage === s.id} data-populated={!!matches.length}
              onClick={() => { setStage(s.id === stage ? null : s.id); choose(""); }}>
              <span>{s.label}</span><b>{matches.length}</b>
            </button>;
          })}
        </div>}
        <div className="nf-row nf-deals-summary">
          <span>{visible.length} {visible.length === 1 ? "deal" : "deals"}</span>
          {stage && <button className="nf-btn plain" onClick={() => setStage(null)}>All stages</button>}
          {stage && deal && <button className="nf-btn plain" onClick={add}><Plus/>Add deal</button>}
        </div>
        {!deal && <Empty title={search ? "No matching deals" : stage ? "No deals in this stage" :
          scope === "Open" ? "No open deals" : "No " + scope.toLowerCase() + " deals"}
          details={scope === "Open" && !stage && !search ? "Create a deal from an enquiry or add one here." : undefined}>
          {search || scope !== "Open" ?
            <button className="nf-btn" onClick={() => { setScope("Open"); setStage(null); setQuery(""); }}>Show open deals</button>
            : <button className="nf-btn" onClick={add}><Plus/>Add deal</button>}
        </Empty>}
        {visible.map(({ deal: d, name, company }) => {
          const customer = [name, company].find(part => part && !d.name.includes(part));
          return <button className="nf-deals-item" key={d.id} aria-current={d === deal ? "true" : undefined}
            onClick={() => choose(d.id)}>
            <Avatar name={company || name || d.name}/>
            <span className="nf-deals-name"><b>{d.name}</b>
              <small>{[stageLabel(d.stage), customer].filter(Boolean).join(" · ")}</small></span>
            <span className="nf-deals-price">{formatMoney(d.amount)}
              {d.closeDate && <small>{prettyDate(d.closeDate)}</small>}</span>
            <ChevronRight/>
          </button>;
        })}
      </div>
    </section>

    {deal && <section className="nf-deals-detail nf-scroll" aria-label="Deal details" key={deal.id}>
      <div className="nf-read">
        <div className="nf-row">
          <button className="nf-btn plain nf-deals-back" onClick={() => choose("")}><ArrowLeft/>Pipeline</button>
          <span className="nf-origin">Added {labelForDate(deal.createdAt)}</span>
          <button className="nf-btn" onClick={() => edit({ kind: "opportunity", id: deal.id })}><Pencil/>Edit deal</button>
        </div>
        <div className="nf-person">
          <Avatar name={current.company || current.name || deal.name}/>
          <div><h1>{deal.name}</h1>
            {(current.name || current.company) && <p>{[current.name, current.company].filter(Boolean).join(" · ")}</p>}
          </div>
        </div>
        <div className="nf-deals-terms">
          <div><b>{formatMoney(deal.amount)} USD</b>
            {deal.closeDate && <small>{scope === "Open" ? "Target close" : "Close date"} · {prettyDate(deal.closeDate)}</small>}
          </div>
          <label className="nf-deals-stage" data-won={scope === "Won"}>
            <select aria-label="Deal stage" value={deal.stage} onChange={e => move(e.target.value as OpportunityStage)}>
              {OPPORTUNITY_STAGES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select><ChevronDown/>
          </label>
        </div>
        <ContactButtons name={current.name || current.company} email={current.email} phone={current.phone} notify={notify}/>
        {current.email || current.phone ? <dl className="nf-facts nf-contact">
          <CopyField title="Email" value={current.email} notify={notify}/>
          <CopyField title="Phone" value={current.phone} notify={notify}/>
        </dl> : <p className="nf-muted">Link a contact with an email or phone number in Edit deal.</p>}
        {deal.notes && <details className="nf-deals-notes"><summary>Project notes</summary><p>{deal.notes}</p></details>}
        <ActivityPanel desk={desk} type="opportunity" id={deal.id}/>
      </div>
    </section>}
  </div>;
}
