// The Agent room's plain logic: saved settings, the request for each provider, and reading a streamed reply.
// No screen code here, so it can be tested.

export type Provider = "anthropic" | "openai";
export type Effort = "off" | "low" | "medium" | "high";

export const PROVIDERS: { id: Provider; name: string; keyHint: string }[] = [
  { id: "anthropic", name: "Anthropic", keyHint: "sk-ant-…" },
  { id: "openai", name: "OpenAI (ChatGPT)", keyHint: "sk-…" },
];

/** Starting lists; "Refresh models" in Settings replaces them with what the key can really use. */
export const FALLBACK_MODELS: Record<Provider, string[]> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
  openai: ["gpt-5", "gpt-5-mini", "gpt-4.1", "gpt-4o", "o3"],
};

export type ProviderSettings = {
  /** Reasoning: off sends nothing; low / medium / high is how hard the model thinks. */
  effort: Effort;
  /** Longest reply, in tokens. */
  maxTokens: number;
  /** Randomness 0 to 2; null leaves it to the provider. Ignored while thinking is on. */
  temperature: number | null;
  system: string;
  /** Where requests go. Blank is the provider's own address; set it to use a proxy or a local gateway. */
  endpoint: string;
};

export type AgentSettings = {
  keys: Record<Provider, string>;
  models: Record<Provider, string[]>;
  settings: Record<Provider, ProviderSettings>;
  /** The model picked at the bottom of the chat, as "provider:model". */
  pick: string;
};

export const defaultProviderSettings = (): ProviderSettings => ({ effort: "off", maxTokens: 4096, temperature: null, system: "", endpoint: "" });

export function defaultSettings(): AgentSettings {
  return {
    keys: { anthropic: "", openai: "" },
    models: { anthropic: [...FALLBACK_MODELS.anthropic], openai: [...FALLBACK_MODELS.openai] },
    settings: { anthropic: defaultProviderSettings(), openai: defaultProviderSettings() },
    pick: "",
  };
}

/** An address without a trailing slash or a pasted /v1 path; anything that is not http(s) is dropped. */
export function cleanEndpoint(raw: string): string {
  const t = raw.trim().replace(/\/+$/, "").replace(/\/v1(\/(messages|chat\/completions|models))?$/, "");
  return /^https?:\/\/[^\s]+$/.test(t) ? t : "";
}
export const DEFAULT_ENDPOINT: Record<Provider, string> = { anthropic: "https://api.anthropic.com", openai: "https://api.openai.com" };
/** The address requests go to: the one typed in Settings if it is valid, otherwise the provider's own. */
export const endpointFor = (provider: Provider, s: ProviderSettings) => cleanEndpoint(s.endpoint) || DEFAULT_ENDPOINT[provider];

export function providerHost(provider: Provider, s: ProviderSettings) {
  try { return new URL(endpointFor(provider, s)).host || "your AI provider"; }
  catch { return "your AI provider"; }
}

const isEffort = (v: unknown): v is Effort => v === "off" || v === "low" || v === "medium" || v === "high";
const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback);

function readProvider(raw: unknown): ProviderSettings {
  const d = defaultProviderSettings();
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    effort: isEffort(r.effort) ? r.effort : d.effort,
    maxTokens: num(r.maxTokens, 256, 128_000, d.maxTokens),
    temperature: typeof r.temperature === "number" && Number.isFinite(r.temperature) ? Math.min(2, Math.max(0, r.temperature)) : null,
    system: typeof r.system === "string" ? r.system.slice(0, 20_000) : "",
    endpoint: typeof r.endpoint === "string" ? r.endpoint.trim().slice(0, 300) : "",
  };
}

/** Reads saved settings; anything odd falls back to the defaults. */
export function readSettings(raw: string | null | undefined): AgentSettings {
  const base = defaultSettings();
  try {
    const data = JSON.parse(raw ?? "null") as Record<string, Record<string, unknown>> | null;
    if (!data || typeof data !== "object") return base;
    for (const p of PROVIDERS) {
      const key = data.keys?.[p.id];
      if (typeof key === "string") base.keys[p.id] = key.trim();
      const list = data.models?.[p.id];
      if (Array.isArray(list)) {
        const clean = list.filter((m): m is string => typeof m === "string" && m.length > 0 && m.length < 120);
        if (clean.length) base.models[p.id] = [...new Set(clean)];
      }
      base.settings[p.id] = readProvider(data.settings?.[p.id]);
    }
    if (typeof data.pick === "string") base.pick = data.pick;
  } catch { /* defaults */ }
  return base;
}

/** The models you can choose from at the bottom: only providers that have a key. */
export function choices(s: AgentSettings): { value: string; provider: Provider; model: string; label: string }[] {
  const out: { value: string; provider: Provider; model: string; label: string }[] = [];
  for (const p of PROVIDERS) if (s.keys[p.id]) for (const model of s.models[p.id]) out.push({ value: `${p.id}:${model}`, provider: p.id, model, label: `${model}` });
  return out;
}

export function splitPick(pick: string): { provider: Provider; model: string } | null {
  const at = pick.indexOf(":");
  if (at < 1) return null;
  const provider = pick.slice(0, at);
  const model = pick.slice(at + 1).trim();
  return (provider === "anthropic" || provider === "openai") && model ? { provider, model } : null;
}

export type Turn = { role: "user" | "assistant"; text: string };

const THINK_BUDGET: Record<Exclude<Effort, "off">, number> = { low: 2048, medium: 8192, high: 24_000 };

export type Prepared = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

/** Newer Anthropic models want "adaptive" thinking with an effort; older ones want a token budget. */
export type ThinkingMode = "adaptive" | "budget";

export function prepareRequest(provider: Provider, model: string, key: string, s: ProviderSettings, turns: Turn[], mode: ThinkingMode = "adaptive"): Prepared {
  const messages = turns.filter(t => t.text.trim()).map(t => ({ role: t.role, content: t.text }));
  if (provider === "anthropic") {
    const thinking = s.effort !== "off";
    const budget = thinking && mode === "budget" ? THINK_BUDGET[s.effort as Exclude<Effort, "off">] : 0;
    // With a token budget, the reply limit must leave room above it.
    const max = budget ? Math.max(s.maxTokens, budget + 1024) : s.maxTokens;
    const body: Record<string, unknown> = { model, max_tokens: max, stream: true, messages };
    if (s.system.trim()) body.system = s.system.trim();
    if (thinking && mode === "budget") body.thinking = { type: "enabled", budget_tokens: budget };
    else if (thinking) { body.thinking = { type: "adaptive" }; body.output_config = { effort: s.effort }; }
    else if (s.temperature !== null) body.temperature = Math.min(1, s.temperature);
    return {
      url: `${endpointFor(provider, s)}/v1/messages`,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body,
    };
  }
  const reasoning = s.effort !== "off";
  const body: Record<string, unknown> = {
    model, stream: true, max_completion_tokens: s.maxTokens,
    messages: [...(s.system.trim() ? [{ role: "system", content: s.system.trim() }] : []), ...messages],
  };
  if (reasoning) body.reasoning_effort = s.effort;
  else if (s.temperature !== null) body.temperature = s.temperature;
  return { url: `${endpointFor(provider, s)}/v1/chat/completions`, headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body };
}

export type Piece = { kind: "text" | "thinking"; text: string };

/** One streamed event from a provider, as the words it adds (or nothing). */
export function readEvent(provider: Provider, data: string): Piece | null {
  if (!data || data === "[DONE]") return null;
  let j: any;
  try { j = JSON.parse(data); } catch { return null; }
  if (provider === "anthropic") {
    if (j.type === "content_block_delta") {
      if (j.delta?.type === "text_delta" && j.delta.text) return { kind: "text", text: j.delta.text };
      if (j.delta?.type === "thinking_delta" && j.delta.thinking) return { kind: "thinking", text: j.delta.thinking };
    }
    return null;
  }
  const delta = j.choices?.[0]?.delta;
  if (delta?.content) return { kind: "text", text: delta.content };
  return null;
}

/** Splits a streamed body into complete `data:` payloads; the unfinished end is returned as `rest`. */
export function takeEvents(buffer: string): { events: string[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  const events: string[] = [];
  for (const block of parts) {
    const data = block.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
    if (data) events.push(data);
  }
  return { events, rest };
}

/** A short, readable reason from a provider's error reply. */
export function errorText(status: number, body: string): string {
  try {
    const j = JSON.parse(body);
    const msg = j?.error?.message ?? j?.message;
    if (typeof msg === "string" && msg) return `${status}: ${msg}`;
  } catch { /* not JSON */ }
  return `${status}: ${body.slice(0, 300) || "request failed"}`;
}

/** The model ids from a provider's model list reply, newest first where the provider says so. */
export function readModelList(provider: Provider, raw: unknown): string[] {
  const rows = (raw as { data?: { id?: unknown }[] } | null)?.data;
  if (!Array.isArray(rows)) return [];
  const ids = rows.map(r => r?.id).filter((id): id is string => typeof id === "string");
  const keep = provider === "openai" ? ids.filter(id => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding|moderation|instruct)/.test(id)) : ids;
  return [...new Set(keep)];
}

export const maskKey = (key: string) => (key.length <= 10 ? "••••••" : `${key.slice(0, 6)}…${key.slice(-4)}`);

/** Reads a streamed reply to the end, calling `onPiece` for each bit of text or thinking. Returns whether anything arrived. */
export async function readStream(provider: Provider, body: ReadableStream<Uint8Array>, onPiece: (p: Piece) => void, requireComplete = false): Promise<boolean> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let got = false;
  let complete = false, cut = false;
  const handle = (data: string) => {
    if (requireComplete) {
      if (data === "[DONE]") complete = true;
      else {
        try {
          const msg = JSON.parse(data);
          const reason = provider === "openai" ? msg.choices?.[0]?.finish_reason : msg.delta?.stop_reason;
          if (reason && reason !== "stop" && reason !== "end_turn" && reason !== "stop_sequence") cut = true;
          if (msg.type === "message_stop" || reason === "stop" || reason === "end_turn") complete = true;
          if (msg.error) cut = true;
        } catch { if (data.trim()) cut = true; }
      }
    }
    const piece = readEvent(provider, data);
    if (piece) { got = true; onPiece(piece); return; }
    // A stream can report its own failure after it has started.
    if (provider === "anthropic" && data.includes('"error"')) {
      let j: any = null;
      try { j = JSON.parse(data); } catch { /* not JSON */ }
      if (j?.type === "error") throw new Error(String(j.error?.message ?? "The stream reported an error."));
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = takeEvents(buffer);
    buffer = rest;
    events.forEach(handle);
  }
  // A final event with no blank line after it.
  buffer += decoder.decode();
  if (buffer.trim()) takeEvents(buffer + "\n\n").events.forEach(handle);
  if (requireComplete && (cut || !complete)) throw new Error("The reply was cut short. No edits were applied.");
  return got;
}

/** True when Anthropic rejected the thinking shape, so the other shape is worth trying. */
export const isThinkingShapeError = (message: string) => /thinking\.type|budget_tokens|output_config/i.test(message);

/** Sends a chat request. If Anthropic rejects the thinking setting's shape, tries the other one once. */
export async function openReply(provider: Provider, model: string, key: string, s: ProviderSettings, turns: Turn[], signal: AbortSignal): Promise<Response> {
  const go = (mode: ThinkingMode) => {
    const req = prepareRequest(provider, model, key, s, turns, mode);
    return fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal });
  };
  let res = await go("adaptive");
  if (!res.ok && provider === "anthropic" && s.effort !== "off") {
    const text = await res.text();
    if (!isThinkingShapeError(text)) throw new Error(errorText(res.status, text));
    res = await go("budget");
  }
  if (!res.ok || !res.body) throw new Error(errorText(res.status, await res.text()));
  return res;
}

/** What to show when a request fails. A bare "Failed to fetch" means the app could not read any reply. */
export function failureText(provider: Provider, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message)) {
    const name = provider === "anthropic" ? "Anthropic" : "OpenAI";
    return `Could not read a reply from ${name}. Check your internet connection and that the key is correct (${name} does not let the app see the reason when a key is rejected).`;
  }
  return message;
}
