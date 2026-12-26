import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Copy, Globe2, PhoneIncoming, Plus, RefreshCw, Search, X } from "lucide-react";
import { ModShell, type RoomProps } from "../mods/ModShell";
import { makeId, useModDocument } from "../mods/modStore";
import { readCrm } from "./crmModel";
import { clientList, createClient, deleteClient, isOpen, STAGES, stageName, type Client, type Stage } from "./clientModel";
import { byDue, labelForDate, localDate, prettyDate } from "./deskModel";
import { useStudioFeed } from "./useStudioFeed";
import { useStudioCounts } from "./useStudioCounts";
import { useQuoteFollow } from "./QuoteFollow";
import { needsYou, QuoteStatus } from "./QuoteStatus";
import { WebsitePanel } from "./WebsitePanel";
import { ClientCard, moneyOrBlank } from "./ClientCard";
import { copyText, openLink, quoteURL } from "./DeskParts";
import "./crm.css";

type Filter = "active" | "due" | Stage;

export function CrmRoom(props: RoomProps) {
  const { doc, update, remove, error, flush, toast } = useModDocument("crm", readCrm);
  const feed = useStudioFeed(doc, update, flush);
  const counts = useStudioCounts(!!doc);
  const quotes = useQuoteFollow(doc);
  const [filter, setFilter] = useState<Filter>("active");
  const [query, setQuery] = useState("");
  const [chosen, choose] = useState("");
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [website, setWebsite] = useState(false);
  const [alert, setAlert] = useState<{ text: string; key?: string } | null>(null);
  const notify = useCallback((text: string) => setAlert({ text }), []);

  useEffect(() => {
    if (!alert) return;
    const id = window.setTimeout(() => setAlert(null), alert.key ? 10000 : 2800);
    return () => clearTimeout(id);
  }, [alert]);
  const incoming = feed.latest;
  useEffect(() => {
    if (!incoming) return;
    const lead = doc?.leads.find(l => l.id === incoming.id);
    const who = lead?.company || lead?.name;
    setAlert({ text: (incoming.kind === "call" ? "Call requested" : "New enquiry") + (who ? " · " + who : ""), key: "lead:" + incoming.id });
  }, [incoming]); // eslint-disable-line react-hooks/exhaustive-deps -- renaming a client must not notify again

  const today = localDate();
  const quoteRows = useMemo(() => new Map((quotes.queue?.rows ?? []).map(r => [r.id, r])), [quotes.queue]);
  const quoteFor = (c: Client) => c.ref.type === "lead" ? quoteRows.get(c.ref.id) : undefined;
  const due = (c: Client) => {
    if (!isOpen(c.stage)) return false;
    const q = quoteFor(c);
    return (!!q && needsYou(q)) || c.callRequested || (!!c.next?.dueDate && c.next.dueDate <= today);
  };
  const all = useMemo(() => doc ? clientList(doc) : [], [doc]);
  const tally: Record<Filter, number> = { active: 0, due: 0, new: 0, talking: 0, quoted: 0, won: 0, lost: 0 };
  for (const c of all) { tally[c.stage]++; if (isOpen(c.stage)) tally.active++; if (due(c)) tally.due++; }
  const search = query.trim().toLowerCase();
  const list = all.filter(c =>
    (filter === "active" ? isOpen(c.stage) : filter === "due" ? due(c) : c.stage === filter)
    && (!search || [c.name, c.person, c.email, c.phone, c.brief.service, c.brief.other].join(" ").toLowerCase().includes(search)))
    .sort((a, b) => {
      if (filter !== "active" && filter !== "due") return 0;
      const da = due(a), db = due(b);
      if (da !== db) return da ? -1 : 1;
      return da && a.next && b.next ? byDue(a.next, b.next) : 0;
    });
  // The open client stays open even when a change moves it out of the list being shown.
  const current = all.find(c => c.key === chosen) ?? list[0];
  useEffect(() => { if (current && current.key !== chosen) choose(current.key); }, [current, chosen]);

  function pick(f: Filter) { setFilter(f); choose(""); setReading(false); }
  function show(key: string) {
    const c = all.find(x => x.key === key);
    setWebsite(false);
    if (c && !list.includes(c)) { setFilter(isOpen(c.stage) ? "active" : c.stage); setQuery(""); }
    choose(key); setReading(true); setAlert(null);
  }
  function add(input: { name: string; reach: string; need: string }) {
    let id = "";
    update(d => createClient(d, input, () => (id = makeId())));
    setAdding(false); setFilter("active"); setQuery("");
    choose("lead:" + id); setReading(true);
  }
  function drop(c: Client) {
    remove("Deleted " + c.name, d => deleteClient(d, c));
    choose(""); setReading(false);
  }

  const checked = feed.lastChecked ? new Date(feed.lastChecked).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const top = <div className="cr-top">
    <button type="button" className="cr-sync" data-state={feed.status} disabled={feed.status === "local"} onClick={() => { feed.refresh(); void quotes.refresh(); }}
      title={checked ? "Website inbox checked at " + checked + ". Check now" : feed.label}>
      <i aria-hidden="true" />{feed.syncing ? "Checking" : feed.label}{feed.status !== "local" && <RefreshCw aria-hidden="true" />}
    </button>
    <button type="button" className="btn-secondary" aria-pressed={website} onClick={() => setWebsite(!website)}>
      <Globe2 />Website{counts.today?.reported ? <small className="cr-count">{counts.today.views}</small> : null}
    </button>
    <button type="button" className="btn-primary" onClick={() => setAdding(true)} disabled={!doc}><Plus />New client</button>
  </div>;

  return <ModShell {...props} room="crm" bleed loading={!doc} error={error} toast={toast} flush={flush} right={top}>
    {doc && <div className="cr-root">
      {website ? <div className="cr-website">
        <div className="cr-website-head">
          <button type="button" className="cr-link" onClick={() => setWebsite(false)}><ArrowLeft />Clients</button>
          <span />
          <button type="button" className="btn-secondary" onClick={() => void copyText(quoteURL, notify)}><Copy />Copy quote link</button>
          <button type="button" className="btn-secondary" onClick={() => void openLink(quoteURL, notify)}>Open quote form<ArrowUpRight /></button>
        </div>
        <WebsitePanel counts={counts} />
      </div> : <div className="cr-split" data-reading={(reading && !!current) || undefined}>
        <aside className="cr-list" aria-label="Clients">
          <label className="cr-search"><Search aria-hidden="true" />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a client" aria-label="Find a client" />
            {query && <button type="button" className="cr-icon" aria-label="Clear search" onClick={() => setQuery("")}><X /></button>}
          </label>
          <nav className="cr-filters" aria-label="Show">
            <FilterButton id="active" label="Active" filter={filter} set={pick} count={tally.active} />
            {(tally.due > 0 || filter === "due") && <FilterButton id="due" label="To do" filter={filter} set={pick} count={tally.due} strong />}
            {STAGES.map(s => <FilterButton key={s.id} id={s.id} label={s.label} filter={filter} set={pick} count={tally[s.id]} />)}
          </nav>
          <ul className="cr-rows">
            {list.map(c => {
              const q = quoteFor(c);
              return <li key={c.key}>
                <button type="button" className="cr-row" aria-current={c === current || undefined} onClick={() => { choose(c.key); setReading(true); }}>
                  <span className="cr-row-main"><b>{c.name}</b><RowWhen c={c} today={today} /></span>
                  <span className="cr-row-sub">
                    {c.callRequested ? <span className="cr-flag"><PhoneIncoming aria-hidden="true" />Call requested</span>
                      : q && needsYou(q) && isOpen(c.stage) ? <span className="cr-flag">Quote email needs you</span>
                      : <span>{c.next && isOpen(c.stage) ? c.next.title : c.person || c.brief.service || c.email || c.phone || "\u00a0"}</span>}
                    {(filter === "active" || filter === "due") && <span className="cr-stage-tag">{stageName(c.stage)}</span>}
                  </span>
                </button>
              </li>;
            })}
          </ul>
          {!list.length && <div className="cr-empty">
            {search ? <><p>No client matches “{query.trim()}”.</p><button type="button" className="btn-secondary" onClick={() => setQuery("")}>Clear search</button></>
              : filter === "due" || (filter === "active" && all.length) ? <p>Nothing to do here.</p>
              : all.length ? <p>No {stageName(filter as Stage).toLowerCase()} clients.</p>
              : <><p>No clients yet. Quote requests from your website land here by themselves.</p>
                  <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus />Add your first client</button></>}
          </div>}
        </aside>
        <section className="cr-detail" aria-label="Client">
          {current ? <>
            <button type="button" className="cr-link cr-back" onClick={() => setReading(false)}><ArrowLeft />All clients</button>
            <ClientCard key={current.key} client={current} doc={doc} update={update} onDelete={drop} notify={notify}
              quote={quoteFor(current) && <QuoteStatus row={quoteFor(current)!} name={current.person || current.name} feed={quotes} notify={notify} />} />
          </> : <div className="cr-empty"><p>Pick a client to see them here.</p></div>}
        </section>
      </div>}
      {adding && <NewClient onAdd={add} onClose={() => setAdding(false)} />}
      {alert && !toast && <div className="cr-toast" role="status"><span>{alert.text}</span>
        {alert.key && <button type="button" onClick={() => show(alert.key!)}>Open</button>}
        <button type="button" className="cr-icon" aria-label="Dismiss" onClick={() => setAlert(null)}><X /></button></div>}
    </div>}
  </ModShell>;
}

function FilterButton({ id, label, filter, set, count, strong }: { id: Filter; label: string; filter: Filter; set: (f: Filter) => void; count: number; strong?: boolean }) {
  return <button type="button" aria-pressed={filter === id} data-strong={strong || undefined} onClick={() => set(id)}>
    {label}{count > 0 && <small>{count}</small>}
  </button>;
}

function RowWhen({ c, today }: { c: Client; today: string }) {
  if (c.next?.dueDate && isOpen(c.stage)) {
    const late = c.next.dueDate < today;
    return <time data-late={late || c.next.dueDate === today || undefined} dateTime={c.next.dueDate}>{late ? "Overdue" : prettyDate(c.next.dueDate)}</time>;
  }
  const money = moneyOrBlank(c.amount);
  return money ? <span className="cr-money">{money}</span> : <time dateTime={c.createdAt}>{labelForDate(c.createdAt)}</time>;
}

function NewClient({ onAdd, onClose }: { onAdd: (input: { name: string; reach: string; need: string }) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [reach, setReach] = useState("");
  const [need, setNeed] = useState("");
  useEffect(() => { const el = dialog.current!; el.showModal(); return () => el.close(); }, []);
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onAdd({ name, reach, need }); };
  return <dialog ref={dialog} className="cr-dialog" onCancel={onClose} aria-labelledby="cr-new-title"
    onClick={e => { if (e.target === dialog.current) onClose(); }}>
    <form onSubmit={submit}>
      <h2 id="cr-new-title">New client</h2>
      <label className="cr-field"><span>Name</span><input autoFocus required value={name} onChange={e => setName(e.target.value)} placeholder="Person or business" /></label>
      <label className="cr-field"><span>Email or phone</span><input value={reach} onChange={e => setReach(e.target.value)} placeholder="Optional" /></label>
      <label className="cr-field"><span>What they need</span><input value={need} onChange={e => setNeed(e.target.value)} placeholder="Optional, e.g. a new website" /></label>
      <div className="cr-form-foot"><span />
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={!name.trim()}>Add client</button>
      </div>
    </form>
  </dialog>;
}
