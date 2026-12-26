import test from "node:test";
import assert from "node:assert/strict";
import {
  convertLead,
  defaultStageProbability,
  emptyCrm,
  exportAccountsCsv,
  pipelineSummary,
  readCrm,
} from "../src/crm/crmModel.ts";

test("readCrm recovers safely from null or malformed input", () => {
  assert.deepEqual(readCrm(null), emptyCrm());
  assert.deepEqual(readCrm("bad"), emptyCrm());

  const doc = readCrm({
    version: 1,
    accounts: [{ id: "a1", name: "Northwind", status: "bogus" }, { id: "", name: "Drop" }],
    contacts: [{ id: "c1", firstName: "Ada", lastName: "Lovelace", accountId: "a1" }],
    leads: [{ id: "l1", name: "Grace", company: "BBN", value: -10 }],
    opportunities: [{ id: "o1", name: "Retainer", stage: "proposal", amount: 12000 }],
    activities: [{ id: "act1", kind: "call", title: "Intro call", relatedType: "account", relatedId: "a1" }],
  });

  assert.equal(doc.accounts.length, 1);
  assert.equal(doc.accounts[0].status, "active");
  assert.equal(doc.contacts.length, 1);
  assert.equal(doc.leads[0].value, 0);
  assert.equal(doc.opportunities[0].probability, 50);
  assert.equal(doc.activities[0].relatedType, "account");
});

test("convertLead creates account, contact, opportunity, and marks lead converted", () => {
  let seq = 1;
  const nextId = () => `id-${seq++}`;
  const base = readCrm({
    version: 1,
    leads: [
      {
        id: "lead-1",
        name: "Clara Oswald",
        company: "Archival Press",
        email: "clara@archival.example",
        phone: "555-0102",
        source: "referral",
        status: "in-process",
        value: 8500,
        notes: "Interested in annual plan",
      },
    ],
  });

  const res = convertLead(base, "lead-1", nextId, "2026-12-19T00:00:00.000Z");
  assert.ok(res);
  assert.equal(res.doc.accounts.length, 1);
  assert.equal(res.doc.accounts[0].name, "Archival Press");
  assert.equal(res.doc.contacts.length, 1);
  assert.equal(res.doc.contacts[0].firstName, "Clara");
  assert.equal(res.doc.contacts[0].lastName, "Oswald");
  assert.equal(res.doc.contacts[0].accountId, res.accountId);
  assert.equal(res.doc.opportunities.length, 1);
  assert.equal(res.doc.opportunities[0].amount, 8500);
  assert.equal(res.doc.opportunities[0].stage, "qualification");
  assert.equal(res.doc.leads[0].status, "converted");
  assert.equal(res.doc.activities.length, 1);
});

test("pipelineSummary computes open, weighted, and won totals accurately", () => {
  const doc = readCrm({
    version: 1,
    opportunities: [
      { id: "1", name: "A", stage: "proposal", amount: 10000, probability: 50 },
      { id: "2", name: "B", stage: "negotiation", amount: 4000, probability: 75 },
      { id: "3", name: "C", stage: "closed-won", amount: 6000, probability: 100 },
      { id: "4", name: "D", stage: "closed-lost", amount: 3000, probability: 0 },
    ],
  });

  const summary = pipelineSummary(doc);
  assert.equal(summary.openCount, 2);
  assert.equal(summary.openTotal, 14000);
  assert.equal(summary.weightedTotal, 8000);
  assert.equal(summary.wonCount, 1);
  assert.equal(summary.wonTotal, 6000);
  assert.equal(summary.lostCount, 1);
  assert.equal(defaultStageProbability("negotiation"), 75);
});

test("exportAccountsCsv escapes commas and quotes cleanly", () => {
  const doc = readCrm({
    version: 1,
    accounts: [{ id: "a1", name: 'Studio, "North"', status: "active", city: "Montreal" }],
  });
  const csv = exportAccountsCsv(doc);
  assert.match(csv, /"Studio, ""North""",active,,Montreal/);
});
