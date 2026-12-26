import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Check, CircleDot, Copy, FileText, Mail, Pencil, Phone, PhoneIncoming, Trash2, Undo2, Users } from "lucide-react";
import { makeId } from "../mods/modStore";
import { formatMoney, type CrmActivity, type CrmDoc } from "./crmModel";
import { gmail, labelForDate, localDate, phoneDigits, prettyDate } from "./deskModel";
import {
  addNote, historyFor, setAmount, setDetails, setNext, setStage, STAGES, type Client, type Stage,
} from "./clientModel";
import { callNumber, copyText, openLink, setDone, type Notify } from "./DeskParts";

type Change = (fn: (d: CrmDoc) => CrmDoc) => void;
type Props = { client: Client; doc: CrmDoc; update: Change; onDelete: (c: Client) => void; notify: Notify; quote?: ReactNode };

const kindIcon = { call: Phone, email: Mail, meeting: Users, task: Check, note: FileText } as const;
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localDate(d); };
const clock = (t?: string) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};

export function ClientCard({ client: c, doc, update, onDelete, notify, quote }: Props) {
  const [editing, setEditing] = useState(false);
  const draft = gmail(c.email, "draft", c.person || c.name, c.callRequested);
  const canCall = !!phoneDigits(c.phone);
  return <article className="cr-card" aria-label={c.name}>
    {editing
      ? <DetailsForm client={c} onSave={d => { update(x => setDetails(x, c.ref, d, undefined, makeId)); setEditing(false); notify("Saved"); }}
          onCancel={() => setEditing(false)} onDelete={() => onDelete(c)} />
      : <header className="cr-head">
          <div className="cr-who">
            <h1>{c.name}</h1>
            <p>{[c.person, c.fromWebsite ? "From your website" : "", "Added " + labelForDate(c.createdAt)].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" className="cr-icon" aria-label="Edit details" title="Edit details" onClick={() => setEditing(true)}><Pencil /></button>
        </header>}

    {!editing && <div className="cr-reach">
      {draft && <button type="button" className="btn-primary" onClick={() => void openLink(draft, notify)}><Mail />Email</button>}
      {canCall && <button type="button" className="btn-secondary" onClick={() => void callNumber(c.phone, notify)}><Phone />Call</button>}
      <span className="cr-reach-text">
        {c.email && <CopyText value={c.email} notify={notify} />}
        {c.phone && <CopyText value={c.phone} notify={notify} />}
        {!c.email && !c.phone && <button type="button" className="cr-link" onClick={() => setEditing(true)}>Add email or phone</button>}
      </span>
    </div>}

    <StageRow client={c} update={update} />
    <NextStep client={c} update={update} />
    {quote}
    <Wants client={c} />
    <Notes client={c} doc={doc} update={update} />
  </article>;
}

function CopyText({ value, notify }: { value: string; notify: Notify }) {
  return <button type="button" className="cr-copy" title={"Copy " + value} onClick={() => void copyText(value, notify)}>
    {value}<Copy aria-hidden="true" />
  </button>;
}

function StageRow({ client: c, update }: { client: Client; update: Change }) {
  const [amount, setAmountText] = useState(c.amount ? String(c.amount) : "");
  const move = (s: Stage) => update(d => setStage(d, c.ref, s, makeId));
  const commit = () => {
    const value = Number(amount.replace(/[^\d.]/g, "")) || 0;
    if (value !== c.amount) update(d => setAmount(d, c.ref, value, makeId));
    setAmountText(value ? String(value) : "");
  };
  return <section className="cr-stage" aria-label="Stage">
    <div className="cr-steps" role="group" aria-label="Move this client">
      {STAGES.filter(s => s.id !== "lost").map(s =>
        <button key={s.id} type="button" aria-pressed={c.stage === s.id} onClick={() => move(s.id)}>{s.label}</button>)}
    </div>
    <button type="button" className="cr-lost" aria-pressed={c.stage === "lost"} onClick={() => move(c.stage === "lost" ? "talking" : "lost")}>
      {c.stage === "lost" ? <><Undo2 />Bring back</> : "Lost"}
    </button>
    <label className="cr-amount">
      <span>Worth</span>
      <b aria-hidden="true">$</b>
      <input inputMode="numeric" placeholder="0" value={amount} aria-label="What this client is worth, in dollars"
        onChange={e => setAmountText(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
    </label>
  </section>;
}

function NextStep({ client: c, update }: { client: Client; update: Change }) {
  const step = c.next;
  const [open, setOpen] = useState(false);
  if (open) return <StepForm step={step} callRequested={c.callRequested}
    onSave={s => { update(d => setNext(d, c.ref, s, makeId)); setOpen(false); }}
    onRemove={step ? () => { update(d => ({ ...d, activities: d.activities.map(a => a.id === step.id ? { ...a, status: "canceled" } : a) })); setOpen(false); } : undefined}
    onCancel={() => setOpen(false)} />;
  if (!step) return <section className="cr-next" data-empty>
    <CircleDot aria-hidden="true" />
    <span className="cr-next-text"><b>No next step</b><small>Plan a call, a reply or a reminder.</small></span>
    <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>Add next step</button>
  </section>;
  const today = localDate();
  const late = !!step.dueDate && step.dueDate < today;
  const when = c.callRequested ? "They asked for a call. Pick a time."
    : step.dueDate ? (late ? "Overdue · " : "") + prettyDate(step.dueDate) + (step.dueTime ? " · " + clock(step.dueTime) : "") : "No date yet";
  const Icon = c.callRequested ? PhoneIncoming : kindIcon[step.kind];
  return <section className="cr-next" data-late={late || c.callRequested || undefined}>
    <Icon aria-hidden="true" />
    <button type="button" className="cr-next-text" onClick={() => setOpen(true)} title="Change next step">
      <b>{c.callRequested ? "Call requested" : step.title}</b><small>{when}</small>
    </button>
    {c.callRequested
      ? <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>Set time</button>
      : <button type="button" className="btn-secondary" onClick={() => update(d => setDone(d, step))}><Check />Done</button>}
  </section>;
}

function StepForm({ step, callRequested, onSave, onRemove, onCancel }: {
  step: CrmActivity | null; callRequested: boolean;
  onSave: (s: { title: string; date: string; time: string }) => void; onRemove?: () => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(callRequested ? "Call" : step?.title ?? "");
  const [date, setDate] = useState(step?.dueDate || addDays(1));
  const [time, setTime] = useState(step?.dueTime ?? "");
  const quick = [["Today", addDays(0)], ["Tomorrow", addDays(1)], ["Next week", addDays(7)]] as const;
  const submit = (e: FormEvent) => { e.preventDefault(); onSave({ title, date, time }); };
  return <form className="cr-next cr-step-form" onSubmit={submit} onKeyDown={e => { if (e.key === "Escape") onCancel(); }}>
    <label className="cr-field cr-wide"><span>Next step</span>
      <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Call back, send the quote…" /></label>
    <div className="cr-when">
      <div className="cr-chips">{quick.map(([label, day]) =>
        <button key={label} type="button" aria-pressed={date === day} onClick={() => setDate(day)}>{label}</button>)}</div>
      <label className="cr-field"><span>Date</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="cr-field"><span>Time (optional)</span><input type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
    </div>
    <div className="cr-form-foot">
      {onRemove && <button type="button" className="cr-link" onClick={onRemove}>Remove step</button>}
      <span />
      <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      <button type="submit" className="btn-primary">Save</button>
    </div>
  </form>;
}

function Wants({ client: c }: { client: Client }) {
  const b = c.brief;
  const facts = [["Service", b.service], ["Budget", b.budget], ["Industry", b.industry], ["Website", b.website], ["Goals", b.goals]]
    .filter(([, v]) => v) as [string, string][];
  if (!facts.length && !b.other.trim()) return null;
  return <section className="cr-wants">
    <h2>What they want</h2>
    {!!facts.length && <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {b.other.trim() && <p>{b.other}</p>}
  </section>;
}

function Notes({ client: c, doc, update }: { client: Client; doc: CrmDoc; update: Change }) {
  const [text, setText] = useState("");
  const past = historyFor(doc, c).filter(a => a.status !== "planned");
  const save = () => { if (!text.trim()) return; update(d => addNote(d, c.ref, text, makeId)); setText(""); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
  };
  return <section className="cr-notes">
    <h2>Notes</h2>
    <div className="cr-note-input">
      <textarea rows={1} value={text} onChange={e => setText(e.target.value)} onKeyDown={key}
        placeholder="Add a note and press Enter" aria-label="Add a note" />
      {text.trim() && <button type="button" className="btn-primary" onClick={save}>Add</button>}
    </div>
    <ol className="cr-log">
      {past.map(a => {
        const Icon = kindIcon[a.kind];
        const body = a.kind === "note" ? a.notes || a.title : a.title + (a.notes && !a.id.startsWith("call-") ? " · " + a.notes : "");
        return <li key={a.id} data-canceled={a.status === "canceled" || undefined}>
          <Icon aria-hidden="true" />
          <p>{body}</p>
          <time dateTime={a.completedAt || a.createdAt}>{a.status === "canceled" ? "Removed" : labelForDate(a.completedAt || a.createdAt, true)}</time>
          {a.kind !== "note" && a.status === "completed" &&
            <button type="button" className="cr-icon" title="Not done yet" aria-label={"Mark " + a.title + " as not done"} onClick={() => update(d => setDone(d, a))}><Undo2 /></button>}
        </li>;
      })}
      <li className="cr-log-start"><CircleDot aria-hidden="true" /><p>{c.fromWebsite ? "Enquiry received" : "Added"}</p>
        <time dateTime={c.createdAt}>{labelForDate(c.createdAt, true)}</time></li>
    </ol>
  </section>;
}

function DetailsForm({ client: c, onSave, onCancel, onDelete }: {
  client: Client; onSave: (d: { person: string; company: string; email: string; phone: string }) => void;
  onCancel: () => void; onDelete: () => void;
}) {
  const [person, setPerson] = useState(c.person || (c.ref.type === "lead" || c.ref.type === "contact" ? c.name : ""));
  const [company, setCompany] = useState(c.person ? c.name : c.ref.type === "account" || c.ref.type === "opportunity" ? c.name : "");
  const [email, setEmail] = useState(c.email);
  const [phone, setPhone] = useState(c.phone);
  const [sure, setSure] = useState(false);
  return <form className="cr-details" onSubmit={e => { e.preventDefault(); if (person.trim() || company.trim()) onSave({ person, company, email, phone }); }}
    onKeyDown={e => { if (e.key === "Escape") onCancel(); }}>
    <div className="cr-grid">
      <label className="cr-field"><span>Name</span><input autoFocus value={person} onChange={e => setPerson(e.target.value)} placeholder="Jordan Lee" /></label>
      <label className="cr-field"><span>Business</span><input value={company} onChange={e => setCompany(e.target.value)} placeholder="Optional" /></label>
      <label className="cr-field"><span>Email</span><input type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="cr-field"><span>Phone</span><input type="tel" value={phone} onChange={e => setPhone(e.target.value)} /></label>
    </div>
    <div className="cr-form-foot">
      {sure
        ? <span className="cr-sure">Delete {c.name} and all its notes? <button type="button" className="btn-danger" onClick={onDelete}><Trash2 />Delete</button>
            <button type="button" className="cr-link" onClick={() => setSure(false)}>Keep</button></span>
        : <button type="button" className="cr-link cr-danger" onClick={() => setSure(true)}>Delete client</button>}
      <span />
      <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      <button type="submit" className="btn-primary">Save</button>
    </div>
  </form>;
}

export const moneyOrBlank = (n: number) => n > 0 ? formatMoney(n) : "";
