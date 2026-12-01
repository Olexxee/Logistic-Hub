import test from "node:test";
import assert from "node:assert/strict";
import { createManualOperationalSettlementsService } from "../src/modules/partner-pricing/manual-operational-settlements.service.js";

const now = new Date("2026-12-01T12:00:00.000Z");

function makeSettlement(overrides = {}) {
  return {
    id: "settlement-1",
    deliveryLegId: "leg-1",
    amountMinor: 8000n,
    currency: "NGN",
    status: "PENDING",
    paymentReference: null,
    deliveryLeg: {
      id: "leg-1",
      parcelBookingId: "booking-1",
      status: "COMPLETED",
      parcelBooking: { id: "booking-1", paymentStatus: "SUCCEEDED" },
    },
    ...overrides,
  };
}

function makeRepository(overrides = {}) {
  const calls = [];
  const item = makeSettlement();
  const repository = {
    calls,
    item,
    transaction: async (callback, options) => {
      calls.push(["transaction", options]);
      return callback({});
    },
    findByDeliveryLeg: async () => overrides.byLeg ?? item,
    findDeliveryLeg: async () => overrides.leg ?? {
      id: "leg-1",
      parcelBookingId: "booking-1",
      sequence: 1,
      status: "ASSIGNED",
      metadata: { pricingSource: "ADMIN_OPERATIONAL_TRIP", executionType: "PLATFORM_MANAGED_DRIVER" },
      parcelBooking: { id: "booking-1", paymentStatus: "SUCCEEDED" },
    },
    findSettlementForPayment: async () => overrides.settlement ?? item,
    findByPaymentReference: async () => overrides.priorReference ?? null,
    upsertLedgerAccounts: async () => [{ id: "funds-1" }, { id: "clearing-1" }],
    lockLedgerAccount: async id => { calls.push(["lock", id]); },
    getLedgerBalance: async () => overrides.balances ?? [
      { side: "CREDIT", _sum: { amountMinor: 10000n } },
      { side: "DEBIT", _sum: { amountMinor: 0n } },
    ],
    claimSettlement: async input => {
      calls.push(["claim", input]);
      item.status = "PAID";
      item.paymentReference = input.paymentReference;
      return { count: overrides.claimCount ?? 1 };
    },
    findJournalEntry: async () => null,
    createLedgerEntries: async entries => { calls.push(["ledger", entries]); },
    createOperationalAudit: async data => { calls.push(["audit", data]); },
    createBookingEvent: async data => { calls.push(["event", data]); },
    findSettlementById: async () => item,
    updateDeliveryLegStatus: async input => {
      calls.push(["leg-update", input]);
      return { count: overrides.legUpdateCount ?? 1 };
    },
  };
  return Object.assign(repository, overrides.repository ?? {});
}

test("settlement is replay-safe for the same payment reference", async () => {
  const item = makeSettlement({ status: "PAID", paymentReference: "BANK-REF-001" });
  const repository = makeRepository({ settlement: item });
  const service = createManualOperationalSettlementsService({
    prismaClient: {}, repository, clock: () => now,
  });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-001", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.replay, true);
  assert.equal(result.item, item);
  assert.equal(repository.calls.some(call => call[0] === "ledger"), false);
});

test("a paid settlement rejects a different payment reference", async () => {
  const repository = makeRepository({
    settlement: makeSettlement({ status: "PAID", paymentReference: "BANK-REF-OLD" }),
  });
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-NEW", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.conflict, "SETTLEMENT_ALREADY_PAID");
});

test("settlement serializes on the shared funds account before reading its balance", async () => {
  const repository = makeRepository();
  const service = createManualOperationalSettlementsService({
    prismaClient: {}, repository, clock: () => now,
  });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-001", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.replay, false);
  assert.equal(repository.calls[0][0], "transaction");
  assert.equal(repository.calls[0][1].isolationLevel, "Serializable");
  const lockIndex = repository.calls.findIndex(call => call[0] === "lock");
  const claimIndex = repository.calls.findIndex(call => call[0] === "claim");
  const ledgerIndex = repository.calls.findIndex(call => call[0] === "ledger");
  assert.ok(lockIndex >= 0);
  assert.ok(claimIndex > lockIndex);
  assert.ok(ledgerIndex > claimIndex);
  const entries = repository.calls.find(call => call[0] === "ledger")[1];
  assert.equal(entries[0].side, "DEBIT");
  assert.equal(entries[1].side, "CREDIT");
  assert.equal(entries[0].amountMinor, 8000n);
  assert.equal(entries[1].amountMinor, 8000n);
  assert.ok(repository.calls.some(call => call[0] === "audit"));
  assert.ok(repository.calls.some(call => call[0] === "event"));
});

test("insufficient operational funds do not claim or post a settlement", async () => {
  const repository = makeRepository({
    balances: [{ side: "CREDIT", _sum: { amountMinor: 7000n } }],
  });
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-002", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.conflict, "OPERATIONAL_FUNDS_INSUFFICIENT");
  assert.equal(repository.calls.some(call => call[0] === "claim"), false);
  assert.equal(repository.calls.some(call => call[0] === "ledger"), false);
});

test("a payment reference already used by another settlement is rejected", async () => {
  const repository = makeRepository({
    priorReference: { id: "settlement-other", deliveryLegId: "leg-other" },
  });
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-003", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.conflict, "PAYMENT_REFERENCE_ALREADY_USED");
  assert.equal(repository.calls.some(call => call[0] === "lock"), false);
});

test("settlement retries a serialization failure and re-evaluates the transaction", async () => {
  const repository = makeRepository();
  let attempts = 0;
  repository.transaction = async (callback, options) => {
    attempts += 1;
    if (attempts === 1) {
      const error = new Error("serialization failure");
      error.code = "P2034";
      throw error;
    }
    repository.calls.push(["transaction", options]);
    return callback({});
  };
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-004", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(attempts, 2);
  assert.equal(result.replay, false);
});

test("platform-managed status transition requires paid booking and a valid transition", async () => {
  const repository = makeRepository();
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.updatePlatformManagedStatus({
    deliveryLegId: "leg-1", status: "IN_TRANSIT", reason: "Driver departed", actorUserId: "admin-1",
  });
  assert.equal(result.status, "IN_TRANSIT");
  assert.equal(result.replay, false);
  assert.ok(repository.calls.some(call => call[0] === "leg-update"));
  assert.ok(repository.calls.some(call => call[0] === "event"));
  assert.ok(repository.calls.some(call => call[0] === "audit"));
});

test("platform-managed status rejects non-platform-managed and unpaid legs", async () => {
  const nonManaged = makeRepository({
    leg: { id: "leg-1", status: "ASSIGNED", metadata: {}, parcelBooking: { paymentStatus: "SUCCEEDED" } },
  });
  const first = createManualOperationalSettlementsService({ prismaClient: {}, repository: nonManaged });
  assert.equal((await first.updatePlatformManagedStatus({
    deliveryLegId: "leg-1", status: "IN_TRANSIT", reason: "Driver departed", actorUserId: "admin-1",
  })).blocker, "NOT_PLATFORM_MANAGED_LEG");

  const unpaid = makeRepository({
    leg: {
      id: "leg-1", status: "ASSIGNED",
      metadata: { pricingSource: "ADMIN_OPERATIONAL_TRIP", executionType: "PLATFORM_MANAGED_DRIVER" },
      parcelBooking: { paymentStatus: "PENDING" },
    },
  });
  const second = createManualOperationalSettlementsService({ prismaClient: {}, repository: unpaid });
  assert.equal((await second.updatePlatformManagedStatus({
    deliveryLegId: "leg-1", status: "IN_TRANSIT", reason: "Driver departed", actorUserId: "admin-1",
  })).blocker, "BOOKING_NOT_PAID");
});

test("platform-managed status reports a compare-and-set conflict", async () => {
  const repository = makeRepository({ legUpdateCount: 0 });
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.updatePlatformManagedStatus({
    deliveryLegId: "leg-1", status: "IN_TRANSIT", reason: "Driver departed", actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "DELIVERY_LEG_STATE_CONFLICT");
});

test("a concurrent duplicate payment reference resolves to replay or conflict after unique violation", async () => {
  const repository = makeRepository();
  repository.transaction = async () => {
    const error = new Error("unique constraint");
    error.code = "P2002";
    throw error;
  };
  repository.findByPaymentReference = async () => ({
    id: "settlement-other",
    deliveryLegId: "leg-other",
    status: "PAID",
    paymentReference: "BANK-REF-RACE",
  });
  const service = createManualOperationalSettlementsService({ prismaClient: {}, repository });
  const result = await service.settle({
    deliveryLegId: "leg-1", paymentReference: "BANK-REF-RACE", reason: "Bank transfer confirmed", actorUserId: "admin-1",
  });
  assert.equal(result.conflict, "PAYMENT_REFERENCE_ALREADY_USED");
});
