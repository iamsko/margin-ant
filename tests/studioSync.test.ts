import { strict as assert } from "node:assert";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { emptyCrm, readCrm } from "../src/crm/crmModel.ts";
import { importStudio, watchStudioInbox, type StudioEvent, type StudioState } from "../src/crm/studioFeed.ts";

const quote: StudioEvent = {
  seq: 11, id: "test", kind: "quote", received: "2026-12-19T10:00:00Z",
  answers: {
    name: "Sam", business: "Test", phone: "", email: "test@example.invalid", industry: "",
    website: "", service: "Site", budget: "", goals: [], other: "",
  },
};
const call: StudioEvent = { ...quote, kind: "call", seq: 14 };

function fixture(t: TestContext, pull: (after: number) => Promise<StudioEvent[]>) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = {
    doc: { ...emptyCrm(), studioCursor: 10 },
    state: {} as Partial<StudioState>, requests: [] as number[], arrivals: [] as number[],
    saves: 0, canSave: true, hidden: false,
  };
  const feed = watchStudioInbox({
    cursor: () => log.doc.studioCursor,
    update: change => { log.doc = change(log.doc) as typeof log.doc; },
    pull: after => { log.requests.push(after); return pull(after); },
    flush: async () => { log.saves++; return log.canSave; },
    publish: patch => {
      Object.assign(log.state, patch);
      if (patch.latest) log.arrivals.push(patch.latest.seq);
    },
    hidden: () => log.hidden,
  });
  t.after(feed.stop);
  const tick = async (ms = 0) => { t.mock.timers.tick(ms); await setImmediate(); };
  return { log, feed, tick };
}

test("orders a page, links the right lead, and ignores duplicate IDs and sequence numbers", () => {
  const events = [call, quote, quote, { ...call, seq: 15 }, { ...quote, seq: 16 }];
  const doc = readCrm(importStudio(emptyCrm(), events));
  assert.equal(doc.leads.length, 1);
  assert.equal(doc.activities.length, 1);
  assert.equal(doc.activities[0].relatedId, doc.leads[0].id);
  assert.equal(doc.studioCursor, 16);
  assert.equal(importStudio(doc, events), doc);
  assert.equal(events[0], call);
});

test("drains pages from saved cursor, preserves edits and does not write for empty polls", async t => {
  const { log, tick } = fixture(t, async after => after === 10 ? [quote] : after === 11 ? [call] : []);
  await tick();
  log.doc.leads[0].notes = "Local edit";
  await tick();
  await tick();
  assert.deepEqual(log.requests, [10, 11, 14]);
  assert.equal(log.doc.leads[0].notes, "Local edit");
  assert.equal(log.doc.activities[0].relatedId, quote.id);
  assert.deepEqual(log.arrivals, [11, 14]);
  assert.equal(log.state.status, "live");
  assert.equal(log.saves, 2);
  assert.equal(log.state.latest?.kind, "call");
  assert.ok(log.state.lastChecked);
  await tick(4999);
  assert.equal(log.requests.length, 3);
  await tick(1);
  assert.equal(log.requests.length, 4);
  assert.equal(log.saves, 2);
});

test("pauses frequent checks in the background and resumes immediately", async t => {
  const { log, feed, tick } = fixture(t, async () => []);
  await tick();
  log.hidden = true;
  feed.visibilityChanged();
  await tick(59999);
  assert.equal(log.requests.length, 1);
  await tick(1);
  assert.equal(log.requests.length, 2);
  log.hidden = false;
  feed.visibilityChanged();
  await tick();
  assert.equal(log.requests.length, 3);
});

test("failure backs off, manual refresh recovers, and invalid data cannot move the cursor", async t => {
  let attempt = 0;
  const { log, tick, feed } = fixture(t, async () => {
    if (++attempt === 1) throw new Error("offline");
    if (attempt === 2) return [quote, { ...call, received: "" }];
    return [quote];
  });
  await tick();
  assert.equal(log.state.status, "offline");
  await tick(5000);
  assert.equal(log.doc.studioCursor, 10);
  assert.equal(log.doc.leads.length, 0);
  assert.equal(log.saves, 0);
  await tick(9999);
  assert.equal(attempt, 2);
  feed.refresh();
  await tick();
  assert.equal(log.state.status, "live");
  assert.equal(log.doc.studioCursor, 11);
});

test("failed vault writes retry without creating duplicate leads or notifications", async t => {
  const { log, tick } = fixture(t, async () => [quote]);
  log.canSave = false;
  await tick();
  assert.equal(log.state.status, "unsaved");
  log.canSave = true;
  await tick(5000);
  assert.equal(log.state.status, "live");
  assert.equal(log.saves, 2);
  assert.equal(log.doc.leads.length, 1);
  assert.deepEqual(log.arrivals, [11]);
});

test("refresh never overlaps a request and completion after unmount does not write", async t => {
  const pending = Promise.withResolvers<StudioEvent[]>();
  const { log, feed, tick } = fixture(t, () => pending.promise);
  await tick();
  feed.refresh();
  feed.visibilityChanged();
  await tick(60000);
  assert.deepEqual(log.requests, [10]);
  feed.stop();
  pending.resolve([quote]);
  await tick(60000);
  assert.equal(log.saves, 0);
  assert.equal(log.doc.leads.length, 0);
  assert.deepEqual(log.requests, [10]);
});
