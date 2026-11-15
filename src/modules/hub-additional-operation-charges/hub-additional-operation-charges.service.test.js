import test from "node:test";
import assert from "node:assert/strict";
import { createHubAdditionalOperationChargesService } from "./hub-additional-operation-charges.service.js";

function fixture({ operation = {}, availability = [{}], tariffs = null } = {}) {
  const calls = { create: [], audits: [] };
  const serviceAt = new Date("2026-11-14T10:00:00.000Z");
  const tariff = {
    id: "tariff-1", version: 3, scope: "HUB_HANDLING", serviceType: "PARCEL_DELIVERY",
    operationType: "SPECIAL_SORTING", hubPointId: "hub-1", parcelCategory: "DOCUMENTS",
    minWeightGrams: 1, maxWeightGrams: 1000, maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
    currency: "NGN", customerChargeMinor: 2500n, platformChargeMinor: 500n,
    effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), effectiveUntil: null,
  };
  const stored = {
    id: "operation-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1", hubPointId: "hub-1",
    operationType: "SPECIAL_SORTING", status: "COMPLETED",
    authorizedByUserId: "manager-1", authorizedAt: serviceAt,
    customerAuthorizedByUserId: "sender-1", customerAuthorizedAt: serviceAt,
    completedByUserId: "operator-1", completedAt: serviceAt,
    packages: [{
      packageId: "package-1", packageCategorySnapshot: "DOCUMENTS", weightGramsSnapshot: 500,
      lengthMmSnapshot: null, widthMmSnapshot: null, heightMmSnapshot: null,
    }],
    parcelBooking: { id: "booking-1", currency: "NGN" },
    deliveryLeg: { id: "leg-1", status: "IN_TRANSIT" },
    hubPoint: { id: "hub-1", status: "ACTIVE" },
    chargeAssessment: null,
    ...operation,
  };
  const tx = {
    hubAdditionalOperation: { findUnique: async () => stored },
    platformOperationalTariffAvailability: { findMany: async () => availability },
    platformOperationalTariff: { findMany: async () => tariffs ?? [tariff] },
    hubAdditionalOperationChargeAssessment: {
      create: async ({ data }) => {
        calls.create.push(data);
        return { id: "assessment-1", ...data, items: data.items.create };
      },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  return { service: createHubAdditionalOperationChargesService({ prismaClient, clock: () => new Date("2026-11-15T10:00:00.000Z") }), calls, stored, tariff, serviceAt };
}

test("assesses each immutable package against the exact effective hub handling tariff", async () => {
  const f = fixture();
  const result = await f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" });
  assert.equal(result.replay, false);
  assert.equal(result.assessment.customerChargeMinor, 2500n);
  assert.equal(result.assessment.platformChargeMinor, 500n);
  assert.equal(result.assessment.totalCustomerChargeMinor, 3000n);
  assert.equal(result.assessment.items[0].tariff.connect.id, "tariff-1");
  assert.equal(f.calls.audits[0].action, "HUB_ADDITIONAL_OPERATION_CHARGE_ASSESSED");
});

test("fails closed when exact hub handling availability is missing", async () => {
  const f = fixture({ availability: [] });
  await assert.rejects(f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" }),
    error => error.code === "HANDLING_NOT_AVAILABLE");
  assert.equal(f.calls.create.length, 0);
});

test("fails closed when no tariff covers the attributed package", async () => {
  const f = fixture({ tariffs: [] });
  await assert.rejects(f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" }),
    error => error.code === "HANDLING_TARIFF_MISSING");
  assert.equal(f.calls.create.length, 0);
});

test("fails closed when tariff coverage is ambiguous", async () => {
  const f = fixture();
  await assert.rejects(f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" }),
    error => error.code === "HANDLING_TARIFF_AMBIGUOUS" || error.code === "HANDLING_TARIFF_MISSING");
  // The fixture's default tariff is unique; this branch is asserted below with a duplicate.
  const duplicate = { ...f.tariff, id: "tariff-2", version: 4 };
  const ambiguous = fixture({ tariffs: [f.tariff, duplicate] });
  await assert.rejects(ambiguous.service.assess({ operationId: "operation-1", actorUserId: "admin-1" }),
    error => error.code === "HANDLING_TARIFF_AMBIGUOUS");
  assert.equal(ambiguous.calls.create.length, 0);
});

test("rejects operations without all approval and completion evidence", async () => {
  const f = fixture({ operation: { customerAuthorizedAt: null, customerAuthorizedByUserId: null } });
  await assert.rejects(f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" }),
    error => error.code === "ADDITIONAL_OPERATION_NOT_BILLABLE");
  assert.equal(f.calls.create.length, 0);
});

test("returns the existing assessment on replay without creating another snapshot", async () => {
  const existing = { id: "assessment-existing", items: [] };
  const f = fixture({ operation: { chargeAssessment: existing } });
  const result = await f.service.assess({ operationId: "operation-1", actorUserId: "admin-1" });
  assert.equal(result.replay, true);
  assert.equal(result.assessment.id, "assessment-existing");
  assert.equal(f.calls.create.length, 0);
});
