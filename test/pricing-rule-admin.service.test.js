import test from "node:test";
import assert from "node:assert/strict";
import { createPricingRuleAdminService } from "../src/modules/partner-pricing/pricing-rule-admin.service.js";

function harness({ existing = [], zone = true } = {}) {
  const rows = existing.map(row => ({ ...row }));
  const events = [];
  const tx = {
    serviceZone: { findUnique: async () => zone ? { id: "zone-1" } : null },
    pricingRule: {
      findMany: async ({ where }) => rows.filter(row => row.isActive && row.id !== where.id?.not
        && row.serviceType === where.serviceType && row.currency === where.currency
        && row.serviceZoneId === where.serviceZoneId
        && (!where.effectiveFrom?.lt || row.effectiveFrom < where.effectiveFrom.lt)
        && (row.effectiveUntil == null || row.effectiveUntil > where.OR[1].effectiveUntil.gt)),
      findFirst: async () => rows.slice().sort((a,b) => b.version-a.version)[0] ?? null,
      findUnique: async ({ where }) => rows.find(row => row.id === where.id) ?? null,
      create: async ({ data }) => { const row = { id: `rule-${rows.length+1}`, ...data, createdAt: new Date() }; rows.push(row); return row; },
      update: async ({ where, data }) => { const row=rows.find(item => item.id===where.id); Object.assign(row,data); return row; },
    },
    operationalAuditEvent: { create: async ({ data }) => { events.push(data); return data; } },
  };
  const prismaClient = { ...tx, $transaction: async callback => callback(tx) };
  return { service: createPricingRuleAdminService({ prismaClient, clock: () => new Date("2026-12-28T00:00:00.000Z") }), rows, events };
}

test("connection-fee drafts are scoped to Parcel Delivery and serialized as minor-unit strings", async () => {
  const h = harness();
  const result = await h.service.createDraft({ actorUserId: "admin-1", input: {
    serviceZoneId: "zone-1", currency: "NGN", fixedConnectionFeeMinor: "2500",
    effectiveFrom: new Date("2026-12-29T00:00:00.000Z"), reason: "Approved commercial draft",
  } });
  assert.equal(result.rule.serviceType, "PARCEL_DELIVERY");
  assert.equal(result.rule.fixedConnectionFeeMinor, "2500");
  assert.equal(result.rule.isActive, false);
  assert.equal(result.rule.version, 1);
  assert.equal(h.events[0].action, "PARCEL_CONNECTION_FEE_DRAFT_CREATED");
});

test("draft creation rejects unknown service zones without creating a rule", async () => {
  const h = harness({ zone: false });
  const result = await h.service.createDraft({ actorUserId: "admin-1", input: {
    serviceZoneId: "missing", currency: "NGN", fixedConnectionFeeMinor: "2500",
    effectiveFrom: new Date("2026-12-29T00:00:00.000Z"), reason: "Approved commercial draft",
  } });
  assert.equal(result.blocker, "SERVICE_ZONE_NOT_FOUND");
  assert.equal(h.rows.length, 0);
});

test("published rules are immutable", async () => {
  const row = { id: "rule-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 1000n, minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n,
    perMinuteMinor: 0n, version: 1, isActive: true, effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const h = harness({ existing: [row] });
  const result = await h.service.updateDraft({ ruleId: "rule-1", actorUserId: "admin-1",
    input: { fixedConnectionFeeMinor: "2000", effectiveFrom: row.effectiveFrom, reason: "Change request" } });
  assert.equal(result.blocker, "PUBLISHED_RULE_IMMUTABLE");
  assert.equal(row.fixedConnectionFeeMinor, 1000n);
});

test("publishing rejects overlapping active rules for the same scope", async () => {
  const active = { id: "active-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 1000n, version: 1, isActive: true,
    effectiveFrom: new Date("2026-12-30T00:00:00Z"), effectiveUntil: null };
  const draft = { id: "draft-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 2000n, minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n,
    perMinuteMinor: 0n, version: 2, isActive: false,
    effectiveFrom: new Date("2026-12-29T00:00:00Z"), effectiveUntil: null };
  const h = harness({ existing: [active, draft] });
  const result = await h.service.publish({ ruleId: "draft-1", actorUserId: "admin-1", reason: "Publish approved fee" });
  assert.equal(result.blocker, "OVERLAPPING_ACTIVE_RULE");
  assert.equal(draft.isActive, false);
});

test("publishing rejects backdated drafts without changing an existing published rule", async () => {
  const previous = { id: "active-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 1000n, version: 1, isActive: true,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const draft = { id: "draft-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 2000n, minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n,
    perMinuteMinor: 0n, version: 2, isActive: false,
    effectiveFrom: new Date("2026-12-27T00:00:00Z"), effectiveUntil: null };
  const h = harness({ existing: [previous, draft] });
  const result = await h.service.publish({ ruleId: "draft-1", actorUserId: "admin-1", reason: "Reject backdated fee" });
  assert.equal(result.blocker, "EFFECTIVE_FROM_IN_PAST");
  assert.equal(draft.isActive, false);
  assert.equal(previous.effectiveUntil, null);
  assert.equal(h.events.length, 0);
});

test("publishing allows a non-overlapping future version and records an audit event", async () => {
  const previous = { id: "active-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 1000n, version: 1, isActive: true,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: new Date("2026-12-30T00:00:00Z") };
  const draft = { id: "draft-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 2000n, minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n,
    perMinuteMinor: 0n, version: 2, isActive: false,
    effectiveFrom: new Date("2026-12-30T00:00:00Z"), effectiveUntil: null };
  const h = harness({ existing: [previous, draft] });
  const result = await h.service.publish({ ruleId: "draft-1", actorUserId: "admin-1", reason: "Publish approved fee" });
  assert.equal(result.rule.isActive, true);
  assert.equal(result.rule.fixedConnectionFeeMinor, "2000");
  assert.equal(h.events.at(-1).action, "PARCEL_CONNECTION_FEE_PUBLISHED");
});

test("publishing a successor closes the prior rule without changing its fee", async () => {
  const previous = { id: "active-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 1000n, version: 1, isActive: true,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const draft = { id: "draft-1", serviceType: "PARCEL_DELIVERY", currency: "NGN", serviceZoneId: null,
    fixedConnectionFeeMinor: 2000n, minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n,
    perMinuteMinor: 0n, version: 2, isActive: false,
    effectiveFrom: new Date("2026-12-30T00:00:00Z"), effectiveUntil: null };
  const h = harness({ existing: [previous, draft] });
  const result = await h.service.publish({ ruleId: "draft-1", actorUserId: "admin-1", reason: "Publish approved fee" });
  assert.equal(result.rule.isActive, true);
  assert.equal(previous.fixedConnectionFeeMinor, 1000n);
  assert.equal(h.rows.find(row => row.id === "active-1").effectiveUntil.toISOString(), "2026-12-30T00:00:00.000Z");
  assert.equal(h.events.some(event => event.entityId === "active-1" && event.action === "PARCEL_CONNECTION_FEE_SUPERSEDED"), true);
});
