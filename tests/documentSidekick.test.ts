import test from "node:test";
import assert from "node:assert/strict";
import { defaultProviderSettings, providerHost, readStream } from "../src/agent/agentModel.ts";
import { DocumentBridge } from "../src/documents/documentBridge.ts";
import { readReply, previewReply, prepareChanges, requestText, type Snapshot } from "../src/documents/sidekickModel.ts";

const block = (value: unknown) => "```document\n" + JSON.stringify(value) + "\n```";
const doc: Snapshot = { title: "Notes", text: "Blue desk", page: 3, pages: 8, token: "local-token", docId: "local-id" };

test("Sidekick keeps prompts and file content separate from editor credentials", () => {
  const request = requestText({ ...doc, selection: "word", text: 'blue <span data-private>NEVER</span>' }, "Check this");
  assert.match(request, /\[private\]/);
  assert.match(request, /word/);
  assert.match(request, /Check this/);
  assert.doesNotMatch(request, /local-id|local-token|NEVER/);
  const big = requestText({ ...doc, text: "x".repeat(120_000) }, "Hi");
  assert.match(big, /"truncated":true/);
  assert.ok(big.length < 101_000);
});
test("Writer edits apply in order and do not accept model-supplied revision or method", () => {
  const edits = [{ op: "replace", find: "desk", text: "table" }, { op: "append", text: "Hello\nNew paragraph" }];
  const reply = readReply("writer", "Two edits\n" + block(edits.map(e => ({ ...e, token: "other", method: "delete" }))));
  assert.deepEqual(reply.changes, edits);
  assert.equal(reply.prose, "Two edits");
  assert.deepEqual(readReply("writer", "This is a question").changes, []);
});
test("An incomplete or invalid later action prevents all automatic changes", () => {
  const ok = block({ op: "insert", text: "A" });
  for (const invalid of ["```document\n{", block({ op: "undo" }), block({ op: "open" }),
      block({ op: "replace", find: "", text: "oops" }), block({ op: "insert", text: 5 })]) {
    assert.throws(() => readReply("writer", ok + "\n" + invalid));
  }
  assert.equal(previewReply("Changing it\n```document\n{\"op\":"), "Changing it");
  assert.throws(() => prepareChanges("writer", { ...doc, truncated: true }, [{ op: "rewrite", text: "short" }]));
  assert.throws(() => prepareChanges("writer", { ...doc, text: "<span data-private>hidden</span>" }, [{ op: "rewrite", text: "short" }]));
});
test("PDF actions validate positions, current page, replacement text and editor scope", () => {
  const edit = readReply("pdf", block({ op: "comment", text: "Remember" }));
  assert.deepEqual(prepareChanges("pdf", doc, edit.changes), [{ op: "comment", text: "Remember", page: 3 }]);
  assert.deepEqual(prepareChanges("pdf", doc, [{ op: "replace", find: "desk", text: "" }]), [{ op: "replace", find: "desk", text: "" }]);
  assert.throws(() => prepareChanges("pdf", doc, [{ op: "highlight", find: "desk", page: 9 }]));
  assert.throws(() => readReply("pdf", block({ op: "insert", text: "a", x: 1.2 })));
  assert.throws(() => readReply("pdf", block({ op: "rewrite", text: "a" })));
  assert.throws(() => readReply("writer", block({ op: "comment", text: "a" })));
});
test("Sidekick scopes drafts and history by file AND editor session", () => {
  const one = new DocumentBridge("writer", {} as HTMLIFrameElement);
  const two = new DocumentBridge("writer", {} as HTMLIFrameElement);
  one.history("a").draft = "secret";
  assert.equal(one.history("a").draft, "secret");
  assert.equal(one.history("b").draft, "");
  assert.equal(two.history("a").draft, "");
});
test("The disclosed destination reflects the configured provider without exposing its URL path", () => {
  assert.equal(providerHost("openai", defaultProviderSettings()), "api.openai.com");
  assert.equal(providerHost("anthropic", { ...defaultProviderSettings(), endpoint: "https://example.org:8400/a/b/v1" }), "example.org:8400");
});
test("The editor bridge validates the displayed file, page and returned revision", async () => {
  const origin = "https://app.invalid";
  const requests: unknown[] = [];
  let result: Partial<Snapshot> = doc;
  const api = { request(method: string, params: object) {
    requests.push([method, params]);
    return Promise.resolve(result);
  }};
  const frame = { isConnected: true, contentWindow: { location: { origin }, pdfcraft: api } };
  const bridge = new DocumentBridge("pdf", frame as unknown as HTMLIFrameElement);
  const globals = globalThis as unknown as Record<string, unknown>;
  const old = [globals.window, globals.location];
  try {
    globals.window = globalThis;
    globals.location = { origin };
    assert.deepEqual(await bridge.status(), { docId: doc.docId, title: doc.title, page: doc.page, pages: doc.pages });
    assert.deepEqual(await bridge.read(doc.docId, doc.page), doc);
    assert.deepEqual(requests, [["sidekick.read", { op: "status" }], ["sidekick.read", { op: "read", page: 3 }]]);
    await assert.rejects(bridge.read("another"), /active file changed/);
    await assert.rejects(bridge.read(doc.docId, 4), /active page changed/);
    result = { docId: doc.docId, token: "new-token" };
    assert.equal(await bridge.apply(doc.docId, doc.token, { op: "undo" }), "new-token");
    assert.deepEqual(requests.at(-1), ["sidekick.apply", { op: "undo", token: doc.token }]);
    result = { docId: "another", token: "other" };
    await assert.rejects(bridge.apply(doc.docId, doc.token, { op: "undo" }), /active file changed/);
    frame.isConnected = false;
    await assert.rejects(bridge.status(), /still opening/);
  } finally {
    if (old[0] === undefined) delete globals.window; else globals.window = old[0];
    if (old[1] === undefined) delete globals.location; else globals.location = old[1];
  }
});
test("Documents require a complete provider response before applying edits", async () => {
  const stream = (...data: unknown[]) => new ReadableStream<Uint8Array>({
    start(c) {
      for (const value of data) c.enqueue(new TextEncoder().encode("data: " + JSON.stringify(value) + "\n\n"));
      c.close();
    },
  });
  const answer = { choices: [{ delta: { content: block({ op: "insert", text: "hi" }) } }] };
  await assert.rejects(readStream("openai", stream(answer), () => {}, true), /cut short/);
  await assert.rejects(readStream("openai", stream(answer, { choices: [{ finish_reason: "length" }] }), () => {}, true), /cut short/);
  assert.equal(await readStream("openai", stream(answer, { choices: [{ finish_reason: "stop" }] }), () => {}, true), true);
  const event = { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } };
  assert.equal(await readStream("anthropic", stream(event, { type: "message_stop" }), () => {}, true), true);
});
