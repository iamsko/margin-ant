// Checking an API key by asking the provider which models it can use.
import { endpointFor, errorText, failureText, readModelList, type AgentSettings, type Provider } from "./agentModel";

export type KeyCheck = { ok: true; models: string[] } | { ok: false; why: string };

export async function checkKey(provider: Provider, key: string, settings: AgentSettings): Promise<KeyCheck> {
  try {
    const headers: Record<string, string> = provider === "anthropic"
      ? { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }
      : { authorization: `Bearer ${key}` };
    const url = `${endpointFor(provider, settings.settings[provider])}/v1/models${provider === "anthropic" ? "?limit=100" : ""}`;
    const res = await fetch(url, { headers });
    if (!res.ok) return { ok: false, why: errorText(res.status, await res.text()) };
    const models = readModelList(provider, await res.json());
    return models.length ? { ok: true, models } : { ok: false, why: "The key worked but no models came back." };
  } catch (err) { return { ok: false, why: failureText(provider, err) }; }
}
