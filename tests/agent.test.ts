// The Agent room: saved settings, provider requests and reading a streamed reply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { choices, defaultSettings, errorText, maskKey, prepareRequest, readEvent, readModelList, readSettings, splitPick, takeEvents, defaultProviderSettings, readStream, cleanEndpoint, endpointFor, failureText, isThinkingShapeError, openReply } from "../src/agent/agentModel.ts";

test("readSettings falls back to defaults on junk", () => {
  assert.deepEqual(readSettings("nope"), defaultSettings());
  assert.deepEqual(readSettings(null), defaultSettings());
  const s = readSettings(JSON.stringify({ keys: { anthropic: "  sk-ant-1  ", openai: 5 }, settings: { openai: { effort: "huge", maxTokens: 1, temperature: 9 } } }));
  assert.equal(s.keys.anthropic, "sk-ant-1");
  assert.equal(s.keys.openai, "");
  assert.equal(s.settings.openai.effort, "off");
  assert.equal(s.settings.openai.maxTokens, 256);
  assert.equal(s.settings.openai.temperature, 2);
});

test("choices lists only providers that have a key", () => {
  const s = defaultSettings();
  assert.equal(choices(s).length, 0);
  s.keys.openai = "sk-x";
  assert.ok(choices(s).every(c => c.provider === "openai"));
  s.keys.anthropic = "sk-ant-x";
  assert.ok(choices(s).some(c => c.provider === "anthropic"));
});

test("splitPick", () => {
  assert.deepEqual(splitPick("openai:gpt-5"), { provider: "openai", model: "gpt-5" });
  assert.equal(splitPick("bogus:x"), null);
  assert.equal(splitPick("openai:"), null);
  assert.equal(splitPick(""), null);
});

test("anthropic request: thinking leaves room and drops temperature", () => {
  const s = { ...defaultProviderSettings(), effort: "medium" as const, maxTokens: 1000, temperature: 0.5, system: " be brief " };
  const r = prepareRequest("anthropic", "claude-sonnet-5-5", "k", s, [{ role: "user", text: "hi" }], "budget");
  assert.equal(r.headers["x-api-key"], "k");
  assert.equal(r.body.system, "be brief");
  assert.deepEqual(r.body.thinking, { type: "enabled", budget_tokens: 8192 });
  assert.ok((r.body.max_tokens as number) > 8192);
  assert.equal(r.body.temperature, undefined);
});

test("anthropic request: newer models get adaptive thinking with an effort", () => {
  const s = { ...defaultProviderSettings(), effort: "high" as const, maxTokens: 4096, temperature: 0.5 };
  const r = prepareRequest("anthropic", "claude-opus-5-5", "k", s, [{ role: "user", text: "hi" }]);
  assert.deepEqual(r.body.thinking, { type: "adaptive" });
  assert.deepEqual(r.body.output_config, { effort: "high" });
  assert.equal(r.body.max_tokens, 4096);
  assert.equal(r.body.temperature, undefined);
  const off = prepareRequest("anthropic", "claude-opus-5-5", "k", { ...s, effort: "off" }, [{ role: "user", text: "hi" }]);
  assert.equal(off.body.thinking, undefined);
  assert.equal(off.body.output_config, undefined);
});

test("the thinking-shape error from Anthropic is recognised", () => {
  assert.ok(isThinkingShapeError('{"error":{"message":"\\"thinking.type.enabled\\" is not supported for this model."}}'));
  assert.ok(!isThinkingShapeError("invalid x-api-key"));
});

test("anthropic request without thinking keeps temperature", () => {
  const s = { ...defaultProviderSettings(), temperature: 3 };
  const r = prepareRequest("anthropic", "m", "k", s, [{ role: "user", text: "hi" }, { role: "assistant", text: "  " }]);
  assert.equal(r.body.temperature, 1);
  assert.equal((r.body.messages as unknown[]).length, 1);
  assert.equal(r.body.thinking, undefined);
});

test("openai request: system message and reasoning effort", () => {
  const s = { ...defaultProviderSettings(), effort: "high" as const, system: "rules" };
  const r = prepareRequest("openai", "gpt-5", "k", s, [{ role: "user", text: "hi" }]);
  assert.equal(r.headers.authorization, "Bearer k");
  assert.equal(r.body.reasoning_effort, "high");
  assert.deepEqual((r.body.messages as { role: string }[]).map(m => m.role), ["system", "user"]);
  assert.equal(r.body.temperature, undefined);
});

test("takeEvents keeps the unfinished end", () => {
  const a = takeEvents('event: x\ndata: {"a":1}\n\ndata: {"b"');
  assert.deepEqual(a.events, ['{"a":1}']);
  assert.equal(a.rest, 'data: {"b"');
  const b = takeEvents(a.rest + ':2}\n\n');
  assert.deepEqual(b.events, ['{"b":2}']);
});

test("readEvent reads text and thinking, ignores the rest", () => {
  assert.deepEqual(readEvent("anthropic", '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}'), { kind: "text", text: "Hi" });
  assert.deepEqual(readEvent("anthropic", '{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}'), { kind: "thinking", text: "hm" });
  assert.equal(readEvent("anthropic", '{"type":"ping"}'), null);
  assert.deepEqual(readEvent("openai", '{"choices":[{"delta":{"content":"yo"}}]}'), { kind: "text", text: "yo" });
  assert.equal(readEvent("openai", "[DONE]"), null);
  assert.equal(readEvent("openai", "{bad"), null);
});

test("errorText and readModelList and maskKey", () => {
  assert.equal(errorText(401, '{"error":{"message":"bad key"}}'), "401: bad key");
  assert.equal(errorText(500, "oops"), "500: oops");
  assert.deepEqual(readModelList("openai", { data: [{ id: "gpt-5" }, { id: "text-embedding-3" }, { id: "whisper-1" }, { id: "gpt-4o-audio-preview" }, { id: "o3" }] }), ["gpt-5", "o3"]);
  assert.deepEqual(readModelList("anthropic", { data: [{ id: "claude-a" }] }), ["claude-a"]);
  assert.deepEqual(readModelList("anthropic", null), []);
  assert.ok(!maskKey("sk-ant-abcdefghijkl").includes("abcdefgh"));
});


const streamOf = (chunks: string[]) => new ReadableStream<Uint8Array>({ start(c) { const e = new TextEncoder(); chunks.forEach(x => c.enqueue(e.encode(x))); c.close(); } });

test("readStream joins pieces even when events are cut mid-way", async () => {
  const sse = [
    'event: message_start\ndata: {"type":"message_start"}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm "}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"lo é"}}\n\n',
  ].join("");
  const bytes = new TextEncoder().encode(sse);
  // Cut into awkward pieces, including inside a multi-byte character.
  const at = bytes.length - 8;
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.slice(0, 37)); c.enqueue(bytes.slice(37, at)); c.enqueue(bytes.slice(at)); c.close(); } });
  let text = "", think = "";
  const got = await readStream("anthropic", body, p => { if (p.kind === "text") text += p.text; else think += p.text; });
  assert.equal(got, true);
  assert.equal(text, "Hello é");
  assert.equal(think, "hm ");
});

test("readStream: openai, and a last event with no blank line", async () => {
  let text = "";
  await readStream("openai", streamOf(['data: {"choices":[{"delta":{"content":"a"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"b"}}]}']), p => { text += p.text; });
  assert.equal(text, "ab");
});

test("readStream reports nothing received, and stream errors", async () => {
  assert.equal(await readStream("openai", streamOf(["data: [DONE]\n\n"]), () => {}), false);
  await assert.rejects(readStream("anthropic", streamOf(['event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n']), () => {}), /Overloaded/);
});

test("endpoint cleaning", () => {
  assert.equal(cleanEndpoint(" http://127.0.0.1:3001/v1/ "), "http://127.0.0.1:3001");
  assert.equal(cleanEndpoint("https://x.test/v1/messages"), "https://x.test");
  assert.equal(cleanEndpoint("not a url"), "");
  assert.equal(endpointFor("openai", { ...defaultProviderSettings(), endpoint: "junk" }), "https://api.openai.com");
  const r = prepareRequest("openai", "m", "k", { ...defaultProviderSettings(), endpoint: "http://localhost:9/" }, [{ role: "user", text: "x" }]);
  assert.equal(r.url, "http://localhost:9/v1/chat/completions");
});

test("failureText explains a bare network failure", () => {
  assert.match(failureText("openai", new TypeError("Failed to fetch")), /Could not read a reply from OpenAI/);
  assert.equal(failureText("anthropic", new Error("401: invalid x-api-key")), "401: invalid x-api-key");
});

test("openReply tries the budget shape when adaptive is refused, and not for other errors", async () => {
  const real = globalThis.fetch;
  const seen: unknown[] = [];
  try {
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body);
      seen.push(body.thinking?.type);
      return body.thinking?.type === "adaptive"
        ? new Response('{"error":{"message":"\\"thinking.type.adaptive\\" is not supported for this model."}}', { status: 400 })
        : new Response("data: {}\n\n", { status: 200 });
    }) as typeof fetch;
    const s = { ...defaultProviderSettings(), effort: "low" as const };
    await openReply("anthropic", "old-model", "k", s, [{ role: "user", text: "hi" }], new AbortController().signal);
    assert.deepEqual(seen, ["adaptive", "enabled"]);
    globalThis.fetch = (async () => new Response('{"error":{"message":"invalid x-api-key"}}', { status: 401 })) as typeof fetch;
    await assert.rejects(openReply("anthropic", "m", "k", s, [{ role: "user", text: "hi" }], new AbortController().signal), /401: invalid x-api-key/);
  } finally { globalThis.fetch = real; }
});
