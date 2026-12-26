// Agent: chat with Anthropic or OpenAI models using your own API keys, with each provider's thinking settings.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Eye, EyeOff, RefreshCw, Settings as Gear, Square, Trash2, X } from "lucide-react";
import { ModShell, type RoomProps } from "../mods/ModShell";
import {
  PROVIDERS, choices, cleanEndpoint, endpointFor, errorText, failureText, maskKey, openReply, providerHost, readModelList, readStream, splitPick,
  type AgentSettings, type Effort, type Provider, type ProviderSettings, type Turn,
} from "./agentModel";
import { getAgentSettings, saveAgentSettings, subscribeAgentSettings } from "./settingsStore";
import { AskPane } from "../sidekick/AskPane";
import type { NoteSummary } from "../types";
import "./agent.css";

/** What the Agent page needs from the app to do real work: read notes, make them, and run actions. */
export type AiBridge = {
  allNotes: NoteSummary[]; folders: { name: string; space: string; current?: boolean }[];
  onOpenNote: (id: string) => void; onCreateNote: (title: string, md: string) => Promise<void>; onAction: (a: never) => Promise<void>;
};

const CHAT_KEY = "marginant.agent.chat.v1";

type Line = Turn & { thinking?: string; error?: boolean };

function loadChat(): Line[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((l: Line) => l && (l.role === "user" || l.role === "assistant") && typeof l.text === "string") : [];
  } catch { return []; }
}

const EFFORTS: { value: Effort; label: string }[] = [
  { value: "off", label: "Off" }, { value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" },
];

export function AgentRoom(props: RoomProps & { ai?: AiBridge }) {
  const settings = useSyncExternalStore(subscribeAgentSettings, getAgentSettings);
  const [lines, setLines] = useState<Line[]>(loadChat);
  const [view, setView] = useState<"chat" | "settings">(() => (settings.keys.anthropic || settings.keys.openai ? "chat" : "settings"));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const save = saveAgentSettings;
  useEffect(() => { try { localStorage.setItem(CHAT_KEY, JSON.stringify(lines.slice(-200))); } catch { /* not saved */ } }, [lines]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines, view]);
  useEffect(() => () => stop.current?.abort(), []);

  const options = useMemo(() => choices(settings), [settings]);
  const current = options.find(o => o.value === settings.pick) ?? options[0];

  async function send() {
    const text = draft.trim();
    if (!text || busy || !current) return;
    const sel = splitPick(current.value)!;
    const turns: Line[] = [...lines.filter(l => !l.error), { role: "user", text }];
    setLines([...turns, { role: "assistant", text: "" }]);
    setDraft("");
    setBusy(true);
    const ctl = new AbortController();
    stop.current = ctl;
    const set = (patch: (l: Line) => Line) => setLines(prev => prev.map((l, i) => (i === prev.length - 1 ? patch(l) : l)));
    try {
      const res = await openReply(sel.provider, sel.model, settings.keys[sel.provider], settings.settings[sel.provider], turns, ctl.signal);
      await readStream(sel.provider, res.body!, piece =>
        set(l => piece.kind === "text" ? { ...l, text: l.text + piece.text } : { ...l, thinking: (l.thinking ?? "") + piece.text }));
      set(l => (l.text || l.thinking ? l : { ...l, text: "(empty reply)", error: true }));
    } catch (err) {
      if (ctl.signal.aborted) set(l => (l.text ? l : { ...l, text: "Stopped.", error: true }));
      else { const why = failureText(sel.provider, err); set(l => ({ ...l, text: l.text ? `${l.text}\n\n— ${why}` : why, error: !l.text })); }
    } finally {
      setBusy(false);
      stop.current = null;
    }
  }

  const effortNow = current ? settings.settings[current.provider].effort : "off";
  const setEffort = (effort: Effort) => {
    if (!current) return;
    save({ ...settings, settings: { ...settings.settings, [current.provider]: { ...settings.settings[current.provider], effort } } });
  };

  const gear = (
    <button type="button" className={`mod-icon agent-gear${view === "settings" ? " is-on" : ""}`} aria-label="Agent settings" aria-pressed={view === "settings"} title="Settings"
      onClick={() => setView(v => (v === "settings" ? "chat" : "settings"))}><Gear size={18} /></button>
  );

  return (
    <ModShell room="agent" {...props} flush={async () => { stop.current?.abort(); return true; }} error="" toast={null} loading={false} bleed right={gear}>
      {view === "settings" ? (
        <SettingsView settings={settings} onSave={save} onDone={() => setView("chat")} />
      ) : props.ai ? (
        // With the app behind it, this page is the same helper as the Sidekick: it can make notes, templates, folders and skill trees.
        <section className="agent-chat agent-ask">
          <AskPane noteId="" noteTitle="" getMarkdown={() => null} setMarkdown={() => undefined}
            allNotes={props.ai.allNotes} folders={props.ai.folders} onOpenNote={props.ai.onOpenNote} onOpenBook={() => undefined}
            onCreateNote={props.ai.onCreateNote} onAction={props.ai.onAction as never}
            onRoom={room => props.onNavigate(room as never, 1)} />
        </section>
      ) : (
        <section className="agent-chat">
          <div className="agent-scroll">
            <div className="agent-thread">
              {lines.length === 0 && (
                <div className="agent-empty">
                  <h1>Agent</h1>
                  <p>{current ? <>Ask anything. Your message goes straight to <b>{current.model}</b> with your key.</> : "Add an API key in Settings to start."}</p>
                </div>
              )}
              {lines.map((l, i) => (
                <article key={i} className={`agent-line is-${l.role}${l.error ? " is-error" : ""}`}>
                  {l.thinking && <details className="agent-think"><summary>Thinking</summary><p>{l.thinking}</p></details>}
                  {(l.text || (busy && i === lines.length - 1)) && <div className="agent-text">{l.text || <span className="agent-dots" aria-label="Thinking">…</span>}</div>}
                </article>
              ))}
              <div ref={end} />
            </div>
          </div>
          <form className="agent-compose" onSubmit={e => { e.preventDefault(); void send(); }}>
            <textarea value={draft} rows={2} placeholder={current ? "Message the agent…" : "Add an API key in Settings first"} disabled={!current}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
            <div className="agent-bar">
              <label className="agent-pick">
                <span className="sr-only">Model</span>
                <select value={current?.value ?? ""} disabled={!options.length} onChange={e => save({ ...settings, pick: e.target.value })}>
                  {!options.length && <option value="">No model: add a key</option>}
                  {PROVIDERS.map(p => {
                    const group = options.filter(o => o.provider === p.id);
                    return group.length ? <optgroup key={p.id} label={p.name}>{group.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup> : null;
                  })}
                </select>
              </label>
              <label className="agent-pick" title="How hard the model thinks before it answers">
                <span className="agent-pick-label">Thinking</span>
                <select value={effortNow} disabled={!current} onChange={e => setEffort(e.target.value as Effort)}>
                  {EFFORTS.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
                </select>
              </label>
              <span className="agent-spacer" />
              {lines.length > 0 && !busy && <button type="button" className="agent-quiet" onClick={() => setLines([])} title="Start a new chat"><Trash2 size={15} /> New chat</button>}
              {busy
                ? <button type="button" className="agent-send" onClick={() => stop.current?.abort()} aria-label="Stop"><Square size={14} fill="currentColor" /></button>
                : <button type="submit" className="agent-send" disabled={!draft.trim() || !current} aria-label="Send"><ArrowUp size={17} /></button>}
            </div>
          </form>
        </section>
      )}
    </ModShell>
  );
}

function SettingsView({ settings, onSave, onDone }: { settings: AgentSettings; onSave: (s: AgentSettings) => void; onDone: () => void }) {
  return (
    <div className="mod-scroll">
      <div className="mod-page agent-settings" data-wide>
        <header className="agent-settings-head">
          <h1>Settings</h1>
          <button type="button" className="mod-main" onClick={onDone}>Done</button>
        </header>
        <p className="mod-muted">Keys are encrypted on this computer. Notes, Agent, PDF and Writer use the same keys and servers.</p>
        {PROVIDERS.map(p => <ProviderCard key={p.id} provider={p.id} name={p.name} hint={p.keyHint} settings={settings} onSave={onSave} />)}
      </div>
    </div>
  );
}

function ProviderCard({ provider, name, hint, settings, onSave }: { provider: Provider; name: string; hint: string; settings: AgentSettings; onSave: (s: AgentSettings) => void }) {
  const key = settings.keys[provider];
  const s = settings.settings[provider];
  const [typed, setTyped] = useState("");
  const [show, setShow] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState("");
  const patch = (p: Partial<ProviderSettings>) => onSave({ ...settings, settings: { ...settings.settings, [provider]: { ...s, ...p } } });

  async function refresh(k = key) {
    if (!k) return;
    setBusy(true); setNote("");
    try {
      const headers: Record<string, string> = provider === "anthropic"
        ? { "x-api-key": k, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }
        : { authorization: `Bearer ${k}` };
      const url = `${endpointFor(provider, s)}/v1/models${provider === "anthropic" ? "?limit=100" : ""}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(errorText(res.status, await res.text()));
      const ids = readModelList(provider, await res.json());
      if (!ids.length) throw new Error("The key worked but no models came back.");
      const latest = getAgentSettings();
      if (latest.keys[provider] !== k || latest.settings[provider].endpoint !== s.endpoint) return;
      onSave({ ...latest, models: { ...latest.models, [provider]: ids } });
      setNote(`Key works. ${ids.length} models found.`);
    } catch (err) { setNote(`Could not check: ${failureText(provider, err)}`); }
    finally { setBusy(false); }
  }

  function saveKey() {
    const k = typed.trim();
    if (!k || busy) return;
    onSave({ ...settings, keys: { ...settings.keys, [provider]: k } });
    setTyped(""); setShow(false);
    void refresh(k);
  }
  function removeKey() {
    onSave({ ...settings, keys: { ...settings.keys, [provider]: "" }, pick: settings.pick.startsWith(provider + ":") ? "" : settings.pick });
    setNote("");
  }
  function addModel() {
    const m = custom.trim();
    if (!m) return;
    onSave({ ...settings, models: { ...settings.models, [provider]: [...new Set([m, ...settings.models[provider]])] }, pick: `${provider}:${m}` });
    setCustom("");
  }

  const label = provider === "anthropic" ? "Thinking budget" : "Reasoning effort";
  return (
    <section className="agent-card" aria-label={name}>
      <h2>{name}</h2>
      <small>Requests and key checks go to {providerHost(provider, s)}.</small>
      <div className="agent-key">
        {key && !typed ? (
          <>
            <code>{maskKey(key)}</code>
            <button type="button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={14} className={busy ? "is-spin" : ""} /> Refresh models</button>
            <button type="button" onClick={removeKey}><X size={14} /> Remove key</button>
          </>
        ) : null}
        <div className="agent-key-row">
          <input type={show ? "text" : "password"} value={typed} placeholder={key ? "Paste a new key to replace it" : `Paste your API key (${hint})`} autoComplete="off" spellCheck={false}
            onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === "Enter") saveKey(); }} />
          <button type="button" className="mod-icon" aria-label={show ? "Hide key" : "Show key"} onClick={() => setShow(v => !v)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          <button type="button" className="mod-main" disabled={!typed.trim() || busy} onClick={saveKey}>Save key</button>
        </div>
        {note && <p className="agent-note" role="status">{note}</p>}
      </div>

      <div className="agent-grid">
        <label>{label}
          <select value={s.effort} onChange={e => patch({ effort: e.target.value as Effort })}>
            {EFFORTS.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
          <small>{provider === "anthropic" ? "Extended thinking: low 2k, medium 8k, high 24k tokens." : "Sent as reasoning_effort for reasoning models. Off sends nothing."}</small>
        </label>
        <label>Max reply length
          <input type="number" min={256} max={128000} step={256} value={s.maxTokens} onChange={e => patch({ maxTokens: Math.min(128000, Math.max(256, Number(e.target.value) || 4096)) })} />
          <small>Tokens. Thinking uses part of this.</small>
        </label>
        <label>Temperature
          <input type="number" min={0} max={2} step={0.1} value={s.temperature ?? ""} placeholder="Default" onChange={e => patch({ temperature: e.target.value === "" ? null : Math.min(2, Math.max(0, Number(e.target.value))) })} />
          <small>Blank uses the provider's default. Ignored while thinking is on.</small>
        </label>
        <label className="is-wide">Endpoint (optional)
          <input value={s.endpoint} placeholder={endpointFor(provider, { ...s, endpoint: "" })} spellCheck={false} onChange={e => patch({ endpoint: e.target.value.trim() })} />
          <small>{s.endpoint && !cleanEndpoint(s.endpoint) ? "That is not a web address (it must start with http:// or https://), so the official address is used." : "Leave blank for the official address. Set it to send requests through your own proxy or gateway."}</small>
        </label>
        <label className="is-wide">System prompt
          <textarea rows={3} value={s.system} placeholder="Optional instructions sent with every message" onChange={e => patch({ system: e.target.value })} />
        </label>
      </div>

      <div className="agent-models">
        <span>Models in the picker</span>
        <ul>{settings.models[provider].map(m => <li key={m}>{m}</li>)}</ul>
        <div className="agent-key-row">
          <input value={custom} placeholder="Add any model id" spellCheck={false} onChange={e => setCustom(e.target.value)} onKeyDown={e => { if (e.key === "Enter") addModel(); }} />
          <button type="button" disabled={!custom.trim()} onClick={addModel}>Add</button>
        </div>
      </div>
    </section>
  );
}
