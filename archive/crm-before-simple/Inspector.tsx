import { useEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { makeId } from "../mods/modStore";
import { localDate, stageUpdate, statuses } from "./deskModel";
import { ACCOUNT_STATUSES, ACTIVITY_KINDS, ACTIVITY_STATUSES, contactFullName, defaultStageProbability,
  LEAD_SOURCES, LEAD_STATUSES, OPPORTUNITY_STAGES, type AccountStatus, type ActivityKind, type ActivityStatus,
  type CrmAccount, type CrmActivity, type CrmContact, type CrmDoc, type CrmEntityType, type CrmLead,
  type CrmOpportunity, type LeadSource, type LeadStatus, type OpportunityStage } from "./crmModel";

export type EditorState =
  | { kind: "account"; id: string | null }
  | { kind: "contact"; id: string | null }
  | { kind: "lead"; id: string | null }
  | { kind: "opportunity"; id: string | null; defaultStage?: OpportunityStage }
  | { kind: "activity"; id: string | null; relatedType?: CrmEntityType; relatedId?: string; title?:string; activityKind?: ActivityKind; status?: ActivityStatus }
  | null;

export function CrmInspector({
  doc,
  editor,
  onClose,
  onUpdate,
  onRemove,
}: {
  doc: CrmDoc;
  editor: NonNullable<EditorState>;
  onClose: () => void;
  onUpdate: (fn: (d: CrmDoc) => CrmDoc) => void;
  onRemove: (text: string, change: (d: CrmDoc) => CrmDoc) => void;
}) {
  const existingAccount = editor.kind === "account" && editor.id ? doc.accounts.find((a) => a.id === editor.id) : null;
  const existingContact = editor.kind === "contact" && editor.id ? doc.contacts.find((c) => c.id === editor.id) : null;
  const existingLead = editor.kind === "lead" && editor.id ? doc.leads.find((l) => l.id === editor.id) : null;
  const existingOpp = editor.kind === "opportunity" && editor.id ? doc.opportunities.find((o) => o.id === editor.id) : null;
  const existingAct = editor.kind === "activity" && editor.id ? doc.activities.find((a) => a.id === editor.id) : null;

  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[]);
  // Form states keyed by editor kind+id via React key on inner component
  return (
    <dialog ref={dialog} className="crm-drawer" onCancel={onClose} aria-label="Record editor">
      <InspectorForm
        key={`${editor.kind}:${editor.id ?? "new"}:${editor.kind === "opportunity" ? editor.defaultStage ?? "" : ""}`}
        doc={doc}
        editor={editor}
        existingAccount={existingAccount}
        existingContact={existingContact}
        existingLead={existingLead}
        existingOpp={existingOpp}
        existingAct={existingAct}
        onClose={onClose}
        onUpdate={onUpdate}
        onRemove={onRemove}
      />
    </dialog>
  );
}

function InspectorForm({
  doc,
  editor,
  existingAccount,
  existingContact,
  existingLead,
  existingOpp,
  existingAct,
  onClose,
  onUpdate,
  onRemove,
}: {
  doc: CrmDoc;
  editor: NonNullable<EditorState>;
  existingAccount: CrmAccount | null | undefined;
  existingContact: CrmContact | null | undefined;
  existingLead: CrmLead | null | undefined;
  existingOpp: CrmOpportunity | null | undefined;
  existingAct: CrmActivity | null | undefined;
  onClose: () => void;
  onUpdate: (fn: (d: CrmDoc) => CrmDoc) => void;
  onRemove: (text: string, change: (d: CrmDoc) => CrmDoc) => void;
}) {
  // Account fields
  const [accName, setAccName] = useState(existingAccount?.name ?? "");
  const [accStatus, setAccStatus] = useState<AccountStatus>(existingAccount?.status ?? "active");
  const [accIndustry, setAccIndustry] = useState(existingAccount?.industry ?? "");
  const [accCity, setAccCity] = useState(existingAccount?.city ?? "");
  const [accWebsite, setAccWebsite] = useState(existingAccount?.website ?? "");
  const [accEmail, setAccEmail] = useState(existingAccount?.email ?? "");
  const [accPhone, setAccPhone] = useState(existingAccount?.phone ?? "");

  // Contact fields
  const [firstName, setFirstName] = useState(existingContact?.firstName ?? "");
  const [lastName, setLastName] = useState(existingContact?.lastName ?? "");
  const [contactTitle, setContactTitle] = useState(existingContact?.title ?? "");
  const [contactAccountId, setContactAccountId] = useState(existingContact?.accountId ?? "");
  const [contactEmail, setContactEmail] = useState(existingContact?.email ?? "");
  const [contactPhone, setContactPhone] = useState(existingContact?.phone ?? "");

  // Lead fields
  const [leadName, setLeadName] = useState(existingLead?.name ?? "");
  const [leadCompany, setLeadCompany] = useState(existingLead?.company ?? "");
  const [leadStatus, setLeadStatus] = useState<LeadStatus>(existingLead?.status ?? "new");
  const [leadSource, setLeadSource] = useState<LeadSource>(existingLead?.source ?? "web");
  const [leadValue, setLeadValue] = useState(String(existingLead?.value ?? ""));
  const [leadEmail, setLeadEmail] = useState(existingLead?.email ?? "");
  const [leadPhone, setLeadPhone] = useState(existingLead?.phone ?? "");

  // Opportunity fields
  const [oppName, setOppName] = useState(existingOpp?.name ?? "");
  const [oppStage, setOppStage] = useState<OpportunityStage>(
    existingOpp?.stage ?? (editor.kind === "opportunity" && editor.defaultStage ? editor.defaultStage : "prospecting")
  );
  const [oppAmount, setOppAmount] = useState(String(existingOpp?.amount ?? ""));
  const [oppProb, setOppProb] = useState(
    String(existingOpp?.probability ?? defaultStageProbability(oppStage))
  );
  const [oppAccountId, setOppAccountId] = useState(existingOpp?.accountId ?? "");
  const [oppContactId, setOppContactId] = useState(existingOpp?.contactId ?? "");
  const [oppCloseDate, setOppCloseDate] = useState(existingOpp?.closeDate ?? "");

  // Activity fields
  const [actTitle, setActTitle] = useState(existingAct?.title ?? (editor.kind==="activity"? editor.title??"" : ""));
  const [actKind, setActKind] = useState<ActivityKind>(existingAct?.kind ?? (editor.kind==="activity"?editor.activityKind??"task":"task"));
  const [actStatus, setActStatus] = useState<ActivityStatus>(existingAct?.status ?? (editor.kind==="activity"?editor.status??"planned":"planned"));
  const [actTime, setActTime] = useState(existingAct?.dueTime ?? "");
  const [actDue, setActDue] = useState(existingAct?.dueDate ?? localDate());
  const [actRelType, setActRelType] = useState<string>(
    existingAct?.relatedType ?? (editor.kind === "activity" ? editor.relatedType ?? "" : "")
  );
  const [actRelId, setActRelId] = useState<string>(
    existingAct?.relatedId ?? (editor.kind === "activity" ? editor.relatedId ?? "" : "")
  );

  const [notes, setNotes] = useState(
    existingAccount?.notes ??
      existingContact?.notes ??
      existingLead?.notes ??
      existingOpp?.notes ??
      existingAct?.notes ??
      ""
  );

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();

    if (editor.kind === "account") {
      if (!accName.trim()) return;
      const rec: CrmAccount = {
        id: existingAccount?.id ?? makeId(),
        name: accName.trim(),
        status: accStatus,
        industry: accIndustry.trim(),
        city: accCity.trim(),
        website: accWebsite.trim(),
        email: accEmail.trim(),
        phone: accPhone.trim(),
        notes,
        createdAt: existingAccount?.createdAt ?? now,
        updatedAt: now,
      };
      onUpdate((d) => ({
        ...d,
        accounts: existingAccount
          ? d.accounts.map((a) => (a.id === rec.id ? rec : a))
          : [rec, ...d.accounts],
      }));
      onClose();
      return;
    }

    if (editor.kind === "contact") {
      if (!firstName.trim() && !lastName.trim()) return;
      const rec: CrmContact = {
        id: existingContact?.id ?? makeId(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        title: contactTitle.trim(),
        accountId: contactAccountId || null,
        email: contactEmail.trim(),
        phone: contactPhone.trim(),
        notes,
        createdAt: existingContact?.createdAt ?? now,
        updatedAt: now,
      };
      onUpdate((d) => ({
        ...d,
        contacts: existingContact
          ? d.contacts.map((c) => (c.id === rec.id ? rec : c))
          : [rec, ...d.contacts],
      }));
      onClose();
      return;
    }

    if (editor.kind === "lead") {
      if (!leadName.trim()) return;
      const rec: CrmLead = {
        id: existingLead?.id ?? makeId(),
        name: leadName.trim(),
        company: leadCompany.trim(),
        status: leadStatus,
        source: leadSource,
        value: Math.max(0, Number(leadValue) || 0),
        email: leadEmail.trim(),
        phone: leadPhone.trim(),
        notes,
        createdAt: existingLead?.createdAt ?? now,
        updatedAt: now,
      };
      onUpdate((d) => ({
        ...d,
        leads: existingLead
          ? d.leads.map((l) => (l.id === rec.id ? rec : l))
          : [rec, ...d.leads],
      }));
      onClose();
      return;
    }

    if (editor.kind === "opportunity") {
      if (!oppName.trim()) return;
      const rec: CrmOpportunity = {
        id: existingOpp?.id ?? makeId(),
        leadId: existingOpp?.leadId,
        name: oppName.trim(),
        stage: oppStage,
        amount: Math.max(0, Number(oppAmount) || 0),
        probability: Math.min(100, Math.max(0, Number(oppProb) || 0)),
        accountId: oppAccountId || null,
        contactId: oppContactId || null,
        closeDate: oppCloseDate,
        notes,
        createdAt: existingOpp?.createdAt ?? now,
        updatedAt: now,
      };
      onUpdate((d) => ({
        ...d,
        opportunities: existingOpp
          ? d.opportunities.map((o) => (o.id === rec.id ? rec : o))
          : [rec, ...d.opportunities],
      }));
      onClose();
      return;
    }

    if (editor.kind === "activity") {
      if (!actTitle.trim()) return;
      const rec: CrmActivity = {
        id: existingAct?.id ?? makeId(),
        title: actTitle.trim(),
        kind: actKind,
        status: actStatus,
        dueDate: actDue,
        dueTime: actDue && actTime || undefined,
        completedAt: actStatus==='completed'?(existingAct?.completedAt??now):undefined,
        relatedType: (actRelType || null) as CrmEntityType | null,
        relatedId: actRelType && actRelId ? actRelId : null,
        notes,
        createdAt: existingAct?.createdAt ?? now,
      };
      onUpdate((d) => ({
        ...(rec.relatedType==="lead" && rec.relatedId && rec.status==="completed" && (rec.kind==="call"||rec.kind==="email") && d.leads.some(l=>l.id===rec.relatedId && l.status==="new")?stageUpdate(d,rec.relatedId,"in-process"):d),
        activities: existingAct
          ? d.activities.map((a) => (a.id === rec.id ? rec : a))
          : [rec, ...d.activities],
      }));
      onClose();
    }
  };

  const handleDelete = () => {
    if (existingAccount) {
      onRemove(`Removed ${existingAccount.name}`, (d) => ({
        ...d,
        accounts: d.accounts.filter((a) => a.id !== existingAccount.id),
      }));
    } else if (existingContact) {
      onRemove(`Removed ${contactFullName(existingContact)}`, (d) => ({
        ...d,
        contacts: d.contacts.filter((c) => c.id !== existingContact.id),
      }));
    } else if (existingLead) {
      onRemove(`Removed ${existingLead.name}`, (d) => ({
        ...d,
        leads: d.leads.filter((l) => l.id !== existingLead.id),
      }));
    } else if (existingOpp) {
      onRemove(`Removed ${existingOpp.name}`, (d) => ({
        ...d,
        opportunities: d.opportunities.filter((o) => o.id !== existingOpp.id),
      }));
    } else if (existingAct) {
      onRemove(`Removed ${existingAct.title}`, (d) => ({
        ...d,
        activities: d.activities.filter((a) => a.id !== existingAct.id),
      }));
    }
    onClose();
  };

  const isEditing = Boolean(existingAccount || existingContact || existingLead || existingOpp || existingAct);
  const heading =
    editor.kind === "account"
      ? isEditing ? "Account" : "New business"
      : editor.kind === "contact"
        ? isEditing ? "Contact" : "New contact"
        : editor.kind === "lead"
          ? isEditing ? "Edit enquiry" : "New enquiry"
          : editor.kind === "opportunity"
            ? isEditing ? "Opportunity" : "New deal"
            : isEditing ? "Edit activity" : actStatus==="planned"?"Schedule follow-up":"Log activity";

  return (
    <form className="crm-form" onSubmit={handleSave}>
      <div className="crm-drawer-head">
        <h2>{heading}</h2>
        <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close inspector">
          <X size={16} />
        </button>
      </div>

      <div className="crm-form-body">
        {editor.kind === "account" && (
          <>
            <label>
              <span>Business name</span>
              <input value={accName} onChange={(e) => setAccName(e.target.value)} required autoFocus placeholder="Business name" />
            </label>
            <div className="crm-row-2">
              <label>
                <span>Status</span>
                <select value={accStatus} onChange={(e) => setAccStatus(e.target.value as AccountStatus)}>
                  {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                <span>Industry</span>
                <input value={accIndustry} onChange={(e) => setAccIndustry(e.target.value)} placeholder="Publishing" />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Email</span>
                <input type="email" value={accEmail} onChange={(e) => setAccEmail(e.target.value)} />
              </label>
              <label>
                <span>Phone</span>
                <input value={accPhone} onChange={(e) => setAccPhone(e.target.value)} />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>City</span>
                <input value={accCity} onChange={(e) => setAccCity(e.target.value)} />
              </label>
              <label>
                <span>Website</span>
                <input value={accWebsite} onChange={(e) => setAccWebsite(e.target.value)} placeholder="https://…" />
              </label>
            </div>
          </>
        )}

        {editor.kind === "contact" && (
          <>
            <div className="crm-row-2">
              <label>
                <span>First name</span>
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required autoFocus />
              </label>
              <label>
                <span>Last name</span>
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Title / Role</span>
                <input value={contactTitle} onChange={(e) => setContactTitle(e.target.value)} placeholder="Managing Editor" />
              </label>
              <label>
                <span>Account</span>
                <select value={contactAccountId} onChange={(e) => setContactAccountId(e.target.value)}>
                  <option value="">None</option>
                  {doc.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Email</span>
                <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
              </label>
              <label>
                <span>Phone</span>
                <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
              </label>
            </div>
          </>
        )}

        {editor.kind === "lead" && (
          <>
            <label>
              <span>Your contact’s name</span>
              <input value={leadName} onChange={(e) => setLeadName(e.target.value)} required autoFocus placeholder="Full name" />
            </label>
            <label>
              <span>Company</span>
              <input value={leadCompany} onChange={(e) => setLeadCompany(e.target.value)} placeholder="Company name" />
            </label>
            <div className="crm-row-2">
              <label>
                <span>Status</span>
                <select value={leadStatus} disabled={existingLead?.status==="converted"} onChange={(e) => setLeadStatus(e.target.value as LeadStatus)}>
                  {LEAD_STATUSES.filter(s=>s!=="converted"||existingLead?.status==="converted").map((s) => <option key={s} value={s}>{statuses[s]}</option>)}
                </select>
              </label>
              <label>
                <span>Source</span>
                <select value={leadSource} onChange={(e) => setLeadSource(e.target.value as LeadSource)}>
                  {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Est. value (USD)</span>
                <input type="number" min={0} value={leadValue} onChange={(e) => setLeadValue(e.target.value)} placeholder="0" />
              </label>
              <label>
                <span>Phone</span>
                <input value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} />
              </label>
            </div>
            <label>
              <span>Email</span>
              <input type="email" value={leadEmail} onChange={(e) => setLeadEmail(e.target.value)} />
            </label>
          </>
        )}

        {editor.kind === "opportunity" && (
          <>
            <label>
              <span>Deal name</span>
              <input value={oppName} onChange={(e) => setOppName(e.target.value)} required autoFocus placeholder="Website redesign" />
            </label>
            <div className="crm-row-2">
              <label>
                <span>Stage</span>
                <select
                  value={oppStage}
                  onChange={(e) => {
                    const st = e.target.value as OpportunityStage;
                    setOppStage(st);
                    setOppProb(String(defaultStageProbability(st)));
                  }}
                >
                  {OPPORTUNITY_STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <label>
                <span>Close date</span>
                <input type="date" value={oppCloseDate} onChange={(e) => setOppCloseDate(e.target.value)} />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Amount (USD)</span>
                <input type="number" min={0} value={oppAmount} onChange={(e) => setOppAmount(e.target.value)} placeholder="0" />
              </label>
              <label>
                <span>Probability (%)</span>
                <input type="number" min={0} max={100} value={oppProb} onChange={(e) => setOppProb(e.target.value)} />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Account</span>
                <select value={oppAccountId} onChange={(e) => setOppAccountId(e.target.value)}>
                  <option value="">None</option>
                  {doc.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label>
                <span>Contact</span>
                <select value={oppContactId} onChange={(e) => setOppContactId(e.target.value)}>
                  <option value="">None</option>
                  {doc.contacts.map((c) => <option key={c.id} value={c.id}>{contactFullName(c)}</option>)}
                </select>
              </label>
            </div>
          </>
        )}

        {editor.kind === "activity" && (
          <>
            <label>
              <span>Subject</span>
              <input value={actTitle} onChange={(e) => setActTitle(e.target.value)} required autoFocus placeholder="Follow-up call" />
            </label>
            <div className="crm-row-2">
              <label>
                <span>Type</span>
                <select value={actKind} onChange={(e) => setActKind(e.target.value as ActivityKind)}>
                  {ACTIVITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              <label>
                <span>Status</span>
                <select value={actStatus} onChange={(e) => setActStatus(e.target.value as ActivityStatus)}>
                  {ACTIVITY_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Due date</span>
                <input type="date" value={actDue} onChange={(e) => setActDue(e.target.value)} />
              </label>
              <label>
                <span>Local time</span>
                <input type="time" disabled={!actDue} value={actDue?actTime:""} onChange={e=>setActTime(e.target.value)} />
              </label>
            </div>
            <div className="crm-row-2">
              <label>
                <span>Related to</span>
                <select
                  value={actRelType}
                  onChange={(e) => {
                    setActRelType(e.target.value);
                    setActRelId("");
                  }}
                >
                  <option value="">None</option>
                  <option value="account">Account</option>
                  <option value="contact">Contact</option>
                  <option value="lead">Lead</option>
                  <option value="opportunity">Opportunity</option>
                </select>
              </label>
              {actRelType ? (
                <label>
                  <span>Record</span>
                  <select required value={actRelId} onChange={(e) => setActRelId(e.target.value)}>
                    <option value="">Choose…</option>
                    {actRelType === "account" && doc.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    {actRelType === "contact" && doc.contacts.map((c) => <option key={c.id} value={c.id}>{contactFullName(c)}</option>)}
                    {actRelType === "lead" && doc.leads.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    {actRelType === "opportunity" && doc.opportunities.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </label>
              ) : null}
            </div>
          </>
        )}

        <label>
          <span>Notes</span>
          <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Context, next steps, key details…" />
        </label>
      </div>

      <div className="crm-drawer-foot">
        {isEditing ? (
          <button type="button" className="crm-danger-btn" onClick={handleDelete}>
            <Trash2 size={13} /> Delete
          </button>
        ) : (
          <span />
        )}
        <div className="crm-foot-actions">
          <button type="button" className="crm-ghost-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="crm-primary-btn">
            {isEditing ? "Save changes" : "Create"}
          </button>
        </div>
      </div>
    </form>
  );
}
