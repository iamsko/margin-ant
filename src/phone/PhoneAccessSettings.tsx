// Settings › Phone access: set it up, approve or deny a phone by its code, remove devices,
// change the password.
import { useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, Smartphone, Trash2, X } from "lucide-react";
import { ensureNotificationPermission } from "../lib/reminders";
import { passwordStrength } from "./phoneCrypto";
import {
  DEFAULT_SITE, approveDevice, type PhoneDevice, changePhonePassword, makeSetupKey, removeDevice, setUpPhoneAccess, syncNow, turnOffPhoneAccess, usePhoneState,
} from "./phoneAccess";
import "./phone.css";

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

function PasswordFields({ onSubmit, label, busy }: { onSubmit: (p: string) => Promise<void>; label: string; busy: boolean }) {
  const [a, setA] = useState(""), [b, setB] = useState("");
  const bits = passwordStrength(a);
  const strong = a.length >= 16 && bits >= 80;
  const problem = !a ? "" : a.length < 16 ? "Use at least 16 characters. A few random words with a number works well." : bits < 80 ? "Mix in another word, a number or a symbol." : b && a !== b ? "The two passwords are not the same." : "";
  return (
    <form className="ph-form" onSubmit={async e => { e.preventDefault(); if (strong && a === b) { await onSubmit(a); setA(""); setB(""); } }}>
      <input type="password" autoComplete="new-password" placeholder="New password" value={a} onChange={e => setA(e.target.value)} aria-label="New password" />
      <input type="password" autoComplete="new-password" placeholder="The same password again" value={b} onChange={e => setB(e.target.value)} aria-label="Repeat the password" />
      <div className="ph-meter" data-level={!a ? 0 : bits < 60 ? 1 : bits < 80 ? 2 : bits < 110 ? 3 : 4}><i /></div>
      {problem && <p className="ph-hint">{problem}</p>}
      <button type="submit" className="fs-update-btn-primary" disabled={busy || !strong || a !== b}><KeyRound size={14} /><span>{label}</span></button>
    </form>
  );
}

/** A phone waiting for approval. You type the code its screen shows; a wrong code cannot be approved. */
function PendingDevice({ device: d, onDeny, onApprove }: { device: PhoneDevice; onDeny: () => void; onApprove: (code: string) => Promise<void> }) {
  const [code, setCode] = useState("");
  const digits = code.replace(/\D/g, "").slice(0, 6);
  const match = digits === d.code;
  return (
    <form className="fs-updates-card ph-pending" role="alert" onSubmit={e => { e.preventDefault(); if (match) void onApprove(digits); }}>
      <Smartphone size={22} aria-hidden="true" />
      <div className="ph-pending-text">
        <strong>{d.name} wants to see your overview</strong>
        <small>Type the code on its screen to approve it. If you did not just sign in on a phone, press Deny. {d.ip && `From ${d.ip}. `}Asked {ago(d.createdAt)}.</small>
      </div>
      <input className="ph-code-input" inputMode="numeric" autoComplete="off" maxLength={7} placeholder="000 000" aria-label="Code shown on the phone"
        value={digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits} onChange={e => setCode(e.target.value)} data-match={match || undefined}
        data-wrong={(digits.length === 6 && !match) || undefined} />
      <div className="ph-actions">
        {digits.length === 6 && !match && <span className="ph-wrong">That code does not match.</span>}
        <button type="button" className="fs-update-btn-secondary" onClick={onDeny}><X size={14} /><span>Deny</span></button>
        <button type="submit" className="fs-update-btn-primary" disabled={!match}><Check size={14} /><span>Approve</span></button>
      </div>
    </form>
  );
}

export function PhoneAccessSettings() {
  const s = usePhoneState();
  const [site, setSite] = useState(DEFAULT_SITE);
  const [setupKey, setSetupKey] = useState("");
  const [madeKey, setMadeKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [changing, setChanging] = useState(false);
  const run = async (job: () => Promise<void>, done = "") => {
    setMessage("");
    try { await job(); if (done) setMessage(done); } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
  };

  if (!s.config) {
    return <>
      <p className="fs-intro">See your calendar, routine and focus on your phone or any browser, at your own site. Notes stay on this computer.</p>
      <div className="fs-updates-card ph-card">
        <ol className="ph-steps">
          <li>
            <strong>Make a set-up key</strong>
            <small>It lets this computer claim your site once. Keep it secret.</small>
            {madeKey ? <div className="ph-key">
              <code>{madeKey}</code>
              <button type="button" className="fs-update-btn-secondary" onClick={() => { void navigator.clipboard.writeText(madeKey); setCopied(true); }}>
                {copied ? <Check size={13} /> : <Copy size={13} />}<span>{copied ? "Copied" : "Copy"}</span></button>
            </div> : <button type="button" className="fs-update-btn-secondary" onClick={() => { const k = makeSetupKey(); setMadeKey(k); setSetupKey(k); setCopied(false); }}><span>Make a set-up key</span></button>}
          </li>
          <li>
            <strong>Add it to your site</strong>
            <small>In Vercel, add it to the website project as <code>VIEWER_SETUP_TOKEN</code>, connect an Upstash Redis database, then publish the site again.</small>
          </li>
          <li>
            <strong>Choose a strong password</strong>
            <small>Your phone asks for it first. Then you approve the phone here.</small>
            <label className="ph-field"><span>Site</span><input value={site} onChange={e => setSite(e.target.value)} spellCheck={false} /></label>
            <label className="ph-field"><span>Set-up key</span><input value={setupKey} onChange={e => setSetupKey(e.target.value)} spellCheck={false} placeholder="Paste the set-up key" /></label>
            <PasswordFields busy={s.busy} label={s.busy ? "Setting up…" : "Turn on phone access"}
              onSubmit={p => run(async () => { await setUpPhoneAccess(site, setupKey, p); void ensureNotificationPermission(); },
                "Phone access is on. Now delete VIEWER_SETUP_TOKEN in Vercel so nobody can use the set-up key again.")} />
          </li>
        </ol>
        {message && <p className="ph-message" role="status">{message}</p>}
      </div>
    </>;
  }

  const pending = s.devices.filter(d => d.status === "pending");
  const approved = s.devices.filter(d => d.status === "approved");
  return <>
    <p className="fs-intro">Open <strong>{s.config.site.replace(/^https?:\/\//, "")}</strong> on your phone. After the password, approve the phone here. Only approved devices can read your overview.</p>

    {pending.map(d => <PendingDevice key={d.id} device={d} onDeny={() => void run(() => removeDevice(d.id))}
      onApprove={code => run(() => approveDevice(d.id, code), "Approved.")} />)}

    <div className="fs-updates-card ph-card">
      <div className="fs-updates-row">
        <div className="fs-updates-version">
          <strong>Devices</strong>
          <small>{s.lastSync ? `Overview sent ${ago(s.lastSync)}` : "Not sent yet"} · it updates every few minutes while this app is open.</small>
        </div>
        <button type="button" className="fs-update-btn-secondary" onClick={() => void run(() => syncNow(true), "Sent.")}><RefreshCw size={14} /><span>Send now</span></button>
      </div>
      {approved.length ? <ul className="ph-devices">
        {approved.map(d => (
          <li key={d.id}>
            <Smartphone size={18} aria-hidden="true" />
            <span><strong>{d.name}</strong><small>Last opened {ago(d.lastSeen)}{d.ip ? ` · ${d.ip}` : ""}</small></span>
            <button type="button" className="fs-update-btn-secondary" title="Sign this device out. It can no longer see anything."
              onClick={() => { if (confirm(`Remove ${d.name}? It is signed out at once and can no longer see your overview.`)) void run(() => removeDevice(d.id), "Removed."); }}>
              <Trash2 size={14} /><span>Remove</span></button>
          </li>
        ))}
      </ul> : <p className="ph-empty">No devices yet.</p>}
      {s.error && <p className="sko-update-error" role="alert">{s.error}</p>}
      {message && <p className="ph-message" role="status">{message}</p>}
    </div>

    <div className="fs-updates-card ph-card">
      <div className="fs-updates-row">
        <div className="fs-updates-version"><strong>Password</strong><small>Changing it does not sign out approved devices.</small></div>
        <button type="button" className="fs-update-btn-secondary" onClick={() => setChanging(v => !v)}><span>{changing ? "Cancel" : "Change password"}</span></button>
      </div>
      {changing && <PasswordFields busy={false} label="Save new password" onSubmit={p => run(async () => { await changePhonePassword(p); setChanging(false); }, "Password changed.")} />}
    </div>

    <button type="button" className="ph-off" onClick={() => { if (confirm("Turn off phone access on this computer? Your phones stop getting updates. To start again you need a new set-up key.")) void turnOffPhoneAccess(); }}>
      Turn off phone access</button>
  </>;
}
