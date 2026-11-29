import test from "node:test";
import assert from "node:assert/strict";
import { hubServiceRateInputSchema, hubServiceRateCardInputSchema } from "../src/modules/partner-pricing/hub-service-tariffs.validators.js";
import { createHubServiceTariffsService } from "../src/modules/partner-pricing/hub-service-tariffs.service.js";

function fakeService(tx, clock = () => new Date("2026-11-15T12:00:00.000Z")) {
  return createHubServiceTariffsService({ prismaClient: { ...tx, $transaction: async (callback) => callback(tx) }, clock });
}
const agreement = {
  id: "agreement-1", partnerId: "partner-1", status: "ACTIVE", currency: "NGN",
  effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveUntil: null,
  partner: { id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" },
};

test("hub service tariff request validates money and effective windows", () => {
  assert.equal(hubServiceRateInputSchema.safeParse({
    serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: "500",
  }).success, true);
  assert.equal(hubServiceRateCardInputSchema.safeParse({
    effectiveFrom: "2026-11-01T00:00:00.000Z", effectiveUntil: "2026-10-01T00:00:00.000Z",
  }).success, false);
});


test("service rejects a category paired with the wrong service unit", async () => {
  const tx = {
    partnerHubServiceRateCard: { findUnique: async () => ({ id: "card-1", status: "DRAFT", agreement, rates: [] }) },
    partnerHubServiceRate: { create: async () => { throw new Error("must not create"); } },
  };
  const result = await fakeService(tx).createRate({
    rateCardId: "card-1", actorUserId: "admin-1",
    input: { serviceCategory: "RECEIVING", serviceUnit: "PER_QUALIFYING_ASSIGNMENT", unitAmountMinor: "500" },
  });
  assert.equal(result.blocker, "SERVICE_UNIT_MISMATCH");
});

test("hub-specific rate creation rejects a hub owned by another partner", async () => {
  let created = false;
  const tx = {
    partnerHubServiceRateCard: { findUnique: async () => ({ id: "card-1", status: "DRAFT", agreement, rates: [] }) },
    hubPoint: { findUnique: async () => ({ id: "hub-1", partnerId: "partner-2" }) },
    partnerHubServiceRate: { create: async () => { created = true; } },
  };
  const result = await fakeService(tx).createRate({
    rateCardId: "card-1", actorUserId: "admin-1",
    input: { serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: "500", hubPointId: "hub-1" },
  });
  assert.equal(result.blocker, "HUB_PARTNER_MISMATCH");
  assert.equal(created, false);
});

test("hub service rate creation rejects overlapping selectors at the same specificity", async () => {
  let created = false;
  const tx = {
    partnerHubServiceRateCard: { findUnique: async () => ({
      id: "card-1", status: "DRAFT", agreement,
      rates: [{ serviceCategory: "CUSTODY", serviceUnit: "PER_CUSTODY_INTERVAL_PACKAGE", hubPointId: null, packageCategory: "BOX", minWeightGrams: 0, maxWeightGrams: 1000 }],
    }) },
    partnerHubServiceRate: { create: async () => { created = true; } },
  };
  const result = await fakeService(tx).createRate({
    rateCardId: "card-1", actorUserId: "admin-1",
    input: { serviceCategory: "CUSTODY", serviceUnit: "PER_CUSTODY_INTERVAL_PACKAGE", unitAmountMinor: "900", packageCategory: "BOX", minWeightGrams: 500, maxWeightGrams: 1500 },
  });
  assert.equal(result.blocker, "RATE_SELECTOR_OVERLAP");
  assert.equal(created, false);
});

test("hub service tariff creation stores integer minor units and writes an audit event atomically", async () => {
  const events = [];
  let stored;
  const tx = {
    partnerHubServiceRateCard: { findUnique: async () => ({ id: "card-1", status: "DRAFT", agreement, rates: [] }) },
    partnerHubServiceRate: { create: async ({ data }) => { stored = data; return { id: "rate-1", ...data }; } },
    operationalAuditEvent: { create: async ({ data }) => { events.push(data); } },
  };
  const result = await fakeService(tx).createRate({
    rateCardId: "card-1", actorUserId: "admin-1",
    input: { serviceCategory: "DRIVER_ASSIGNMENT", serviceUnit: "PER_QUALIFYING_ASSIGNMENT", unitAmountMinor: "12500" },
  });
  assert.equal(stored.unitAmountMinor, 12500n);
  assert.equal(result.rate.unitAmountMinor, "12500");
  assert.equal(events[0].actorUserId, "admin-1");
  assert.equal(events[0].action, "PARTNER_HUB_SERVICE_RATE_ADDED");
});

test("rate resolution prefers one exact hub rate over the partner-wide rate", async () => {
  const card = {
    id: "card-1", version: 2, status: "ACTIVE", currency: "NGN",
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveUntil: null,
    agreement: { ...agreement },
    rates: [
      { id: "wide", serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: 400n, hubPointId: null, packageCategory: null, minWeightGrams: null, maxWeightGrams: null },
      { id: "exact", serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: 650n, hubPointId: "hub-1", packageCategory: "BOX", minWeightGrams: 0, maxWeightGrams: 10000 },
    ],
  };
  const tx = {
    transportPartner: { findUnique: async () => agreement.partner },
    hubPoint: { findUnique: async () => ({ id: "hub-1", partnerId: "partner-1", status: "ACTIVE" }) },
    partnerAgreement: { findMany: async () => [{ ...agreement, hubServiceRateCards: [card] }] },
  };
  const result = await fakeService(tx).resolveRate({
    partnerId: "partner-1", hubPointId: "hub-1", serviceCategory: "RECEIVING",
    serviceUnit: "PER_ACCEPTED_PACKAGE", currency: "NGN", packageCategory: "BOX",
    weightGrams: 500, eventAt: new Date("2026-11-10T12:00:00.000Z"),
  });
  assert.equal(result.rate.rateId, "exact");
  assert.equal(result.rate.unitAmountMinor, "650");
  assert.equal(result.rate.agreementId, "agreement-1");
});

test("rate resolution fails closed when the winning hub-specific scope is ambiguous", async () => {
  const row = { serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: 1n, hubPointId: "hub-1", packageCategory: null, minWeightGrams: null, maxWeightGrams: null };
  const card = {
    id: "card-1", version: 1, status: "ACTIVE", currency: "NGN",
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveUntil: null,
    agreement, rates: [{ ...row, id: "a" }, { ...row, id: "b" }],
  };
  const tx = {
    transportPartner: { findUnique: async () => agreement.partner },
    hubPoint: { findUnique: async () => ({ id: "hub-1", partnerId: "partner-1", status: "ACTIVE" }) },
    partnerAgreement: { findMany: async () => [{ ...agreement, hubServiceRateCards: [card] }] },
  };
  const result = await fakeService(tx).resolveRate({
    partnerId: "partner-1", hubPointId: "hub-1", serviceCategory: "RECEIVING",
    serviceUnit: "PER_ACCEPTED_PACKAGE", currency: "NGN", packageCategory: "BOX",
    weightGrams: 500, eventAt: new Date("2026-11-10T12:00:00.000Z"),
  });
  assert.equal(result.blocker, "AMBIGUOUS_RATE");
});

test("request schema accepts the enum shape; semantic selector rules live in the service", () => {
  const result = hubServiceRateInputSchema.safeParse({
    serviceCategory: "DRIVER_ASSIGNMENT", serviceUnit: "PER_QUALIFYING_ASSIGNMENT",
    unitAmountMinor: "1000", packageCategory: "BOX",
  });
  assert.equal(result.success, true);
});

test("service rejects package selectors on driver-assignment rates", async () => {
  const tx = {
    partnerHubServiceRateCard: { findUnique: async () => ({ id: "card-1", status: "DRAFT", agreement, rates: [] }) },
    partnerHubServiceRate: { create: async () => { throw new Error("must not create"); } },
  };
  const result = await fakeService(tx).createRate({
    rateCardId: "card-1", actorUserId: "admin-1",
    input: { serviceCategory: "DRIVER_ASSIGNMENT", serviceUnit: "PER_QUALIFYING_ASSIGNMENT", unitAmountMinor: "1000", packageCategory: "BOX" },
  });
  assert.equal(result.blocker, "PACKAGE_SELECTOR_NOT_ALLOWED");
});


test("hub-service rate-card version allocation locks its agreement before reading the latest version", async () => {
  const calls = [];
  let created;
  const tx = {
    $queryRaw: async () => { calls.push("lock"); return [{ id: "agreement-1" }]; },
    partnerAgreement: { findUnique: async () => { calls.push("agreement"); return agreement; } },
    partnerHubServiceRateCard: {
      findFirst: async () => { calls.push("latest"); return { version: 7 }; },
      create: async ({ data }) => { calls.push("create"); created = data; return { id: "hub-card-8", ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.push("audit"); return data; } },
  };
  const result = await fakeService(tx).createCard({
    agreementId: "agreement-1", actorUserId: "admin-1",
    input: { effectiveFrom: new Date("2026-11-01T00:00:00Z") },
  });
  assert.equal(result.rateCard.version, 8);
  assert.equal(created.version, 8);
  assert.deepEqual(calls, ["lock", "agreement", "latest", "create", "audit"]);
});
