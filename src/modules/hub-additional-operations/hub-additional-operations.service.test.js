import test from "node:test";
import assert from "node:assert/strict";
import { createHubAdditionalOperationsService } from "./hub-additional-operations.service.js";

function fixture(overrides = {}) {
  const calls = { create: 0, audits: [] };
  const packageRow = {
    id: "package-1", parcelBookingId: "booking-1", packageCategory: "DOCUMENTS",
    weightGrams: 500, lengthMm: null, widthMm: null, heightMm: null,
    assessmentStatus: "MEASURED",
    ...overrides.packageRow,
  };
  let storedOperation = null;
  const tx = {
    hubPoint: { findUnique: async () => ({ id: "hub-1", name: "Hub 1", status: "ACTIVE" }) },
    hubPointOperator: {
      findUnique: async () => ({
        id: "membership-1", role: overrides.membershipRole ?? "OPERATOR", isActive: true,
        user: { status: "ACTIVE", emailVerifiedAt: new Date() },
      }),
    },
    deliveryLeg: {
      findUnique: async () => ({
        id: "leg-1", parcelBookingId: "booking-1", status: "IN_TRANSIT",
        originHubPointId: "hub-1", destinationHubPointId: "hub-2",
        parcelBooking: {
          id: "booking-1", publicReference: "LH-001", senderId: "sender-1",
          integrationClientId: null, status: "IN_TRANSIT",
        },
      }),
    },
    hubIntakeRecord: { findFirst: async () => ({ id: "intake-1", receivedAt: new Date() }) },
    parcelBookingPackage: { findMany: async () => overrides.packages ?? [packageRow] },
    hubAdditionalOperation: {
      findUnique: async ({ where }) => {
        if (where.idempotencyKey) return storedOperation;
        return overrides.operation ?? null;
      },
      findMany: async () => [],
      create: async ({ data }) => {
        calls.create += 1;
        storedOperation = {
          id: "operation-1",
          ...data,
          packages: data.packages.create,
          parcelBooking: { id: "booking-1", publicReference: "LH-001", senderId: "sender-1", integrationClientId: null },
          deliveryLeg: { id: "leg-1", status: "IN_TRANSIT", sequence: 1 },
          hubPoint: { id: "hub-1", name: "Hub 1", status: "ACTIVE" },
        };
        return storedOperation;
      },
      update: async ({ data }) => ({ ...overrides.operation, ...data, id: "operation-1" }),
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  return { service: createHubAdditionalOperationsService({ prismaClient }), calls, tx, get storedOperation() { return storedOperation; } };
}

const request = {
  parcelBookingId: "booking-1",
  deliveryLegId: "leg-1",
  hubPointId: "hub-1",
  operationType: "SPECIAL_SORTING",
  reason: "Sort fragile items separately",
  packageIds: ["package-1"],
  evidence: [],
  idempotencyKey: "hat09b-request-0001",
  actorUserId: "operator-1",
};

test("request snapshots measured packages and creates an audited REQUESTED operation", async () => {
  const f = fixture();
  const result = await f.service.create(request);
  assert.equal(result.operation.status, "REQUESTED");
  assert.equal(result.operation.packages[0].packageCategorySnapshot, "DOCUMENTS");
  assert.equal(result.operation.packages[0].weightGramsSnapshot, 500);
  assert.equal(f.calls.create, 1);
  assert.equal(f.calls.audits[0].action, "HUB_ADDITIONAL_OPERATION_REQUESTED");
});

test("request rejects packages without measured weight evidence", async () => {
  const f = fixture({ packageRow: { assessmentStatus: "DECLARED" } });
  await assert.rejects(
    f.service.create(request),
    error => error.code === "PACKAGE_MEASUREMENT_REQUIRED",
  );
  assert.equal(f.calls.create, 0);
});

test("request idempotency replays an identical payload and rejects key reuse", async () => {
  const f = fixture();
  const first = await f.service.create(request);
  const replay = await f.service.create(request);
  assert.equal(replay.replay, true);
  assert.equal(replay.operation.id, first.operation.id);
  assert.equal(f.calls.create, 1);
  await assert.rejects(
    f.service.create({ ...request, reason: "Different work requested" }),
    error => error.code === "IDEMPOTENCY_KEY_REUSED",
  );
});

test("request cannot attach a package from another booking", async () => {
  const f = fixture({ packages: [] });
  await assert.rejects(
    f.service.create(request),
    error => error.code === "PACKAGE_BOOKING_MISMATCH",
  );
  assert.equal(f.calls.create, 0);
});

test("requester cannot operationally authorize their own operation", async () => {
  const operation = {
    id: "operation-1", hubPointId: "hub-1", requestedByUserId: "manager-1",
    status: "REQUESTED",
  };
  const f = fixture({ membershipRole: "MANAGER", operation });
  await assert.rejects(
    f.service.authorize({ operationId: "operation-1", actorUserId: "manager-1", reason: "Review completed" }),
    error => error.code === "SEPARATION_OF_DUTIES_REQUIRED",
  );
});

test("completion is blocked until sender authorization is recorded", async () => {
  const operation = {
    id: "operation-1", hubPointId: "hub-1", requestedByUserId: "operator-1",
    status: "AUTHORIZED", authorizedAt: new Date(), customerAuthorizedAt: null,
    evidence: { request: [] },
    parcelBooking: { id: "booking-1", senderId: "sender-1", integrationClientId: null },
  };
  const f = fixture({ operation });
  await assert.rejects(
    f.service.complete({ operationId: "operation-1", actorUserId: "operator-1", evidence: [{ uri: "https://example.com/proof.jpg", type: "IMAGE" }] }),
    error => error.code === "OPERATION_AUTHORIZATIONS_REQUIRED",
  );
});
