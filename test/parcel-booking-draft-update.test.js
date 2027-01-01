import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsRepository } from "../src/modules/parcels/parcel-bookings.repository.js";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";
import { createParcelBookingsController } from "../src/modules/parcels/parcel-bookings.controller.js";
import { validateUpdateParcelBooking } from "../src/modules/parcels/parcel-bookings.validators.js";

const validBooking = {
  pickupAddress: "12 Allen Avenue, Ikeja, Lagos",
  pickup: { latitude: 6.6018, longitude: 3.3515 },
  destinationAddress: "10 Herbert Macaulay Way, Yaba, Lagos",
  destination: { latitude: 6.5095, longitude: 3.3711 },
  recipientName: "Recipient Name",
  recipientPhone: "+2348012345678",
  packages: [{ packageCategory: "documents", weightGrams: 300 }],
};

function draft(overrides = {}) {
  return {
    id: "booking_1",
    senderId: "sender_1",
    status: "DRAFT",
    paymentStatus: "INITIALIZED",
    customerPayableMinor: null,
    paidAt: null,
    updatedAt: new Date("2027-01-01T10:00:00.000Z"),
    deliveryLegs: [],
    assignments: [],
    offers: [],
    paymentAttempts: [],
    custodyHandovers: [],
    hubIntakeRecords: [],
    additionalOperations: [],
    quotes: [],
    events: [],
    ...overrides,
  };
}

function response() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("draft update validator accepts a full replacement without an idempotency header", () => {
  const req = { body: validBooking, headers: { "if-match": '"2027-01-01T10:00:00.000Z"' }, validated: { params: { bookingId: "booking_1" } } };
  let error = null;
  validateUpdateParcelBooking(req, null, value => { error = value ?? null; });
  assert.equal(error, null);
  assert.deepEqual(req.validated.params, { bookingId: "booking_1" });
  assert.equal(req.validated.body.packages[0].packageCategory, "documents");
  assert.equal(req.validated.expectedUpdatedAt.toISOString(), "2027-01-01T10:00:00.000Z");
});

test("draft update validator requires an If-Match version header", () => {
  const req = { body: validBooking, headers: {} };
  let error = null;
  validateUpdateParcelBooking(req, null, value => { error = value ?? null; });
  assert.ok(error);
});

test("draft update validator rejects lifecycle fields and incomplete replacement payloads", () => {
  for (const body of [{ ...validBooking, status: "COMPLETED" }, { ...validBooking, recipientName: "" }]) {
    const req = { body };
    let error = null;
    validateUpdateParcelBooking(req, null, value => { error = value ?? null; });
    assert.ok(error);
  }
});

test("repository replaces package facts, supersedes offered quotes and records an audit event atomically", async () => {
  const current = draft();
  const updatedBooking = { ...current, pickupAddress: "Updated sender address", parcelPackages: [{ packageSequence: 1, packageCategory: "documents" }] };
  const calls = [];
  let transactionOptions;
  const tx = {
    parcelBooking: {
      findFirst: async args => { calls.push(["findFirst", args]); return current; },
      updateMany: async args => { calls.push(["updateBooking", args]); return { count: 1 }; },
      findUnique: async args => { calls.push(["findUnique", args]); return updatedBooking; },
    },
    parcelBookingPackage: {
      deleteMany: async args => { calls.push(["deletePackages", args]); return { count: 1 }; },
      createMany: async args => { calls.push(["createPackages", args]); return { count: args.data.length }; },
    },
    shipmentQuote: {
      updateMany: async args => { calls.push(["supersedeQuotes", args]); return { count: 2 }; },
    },
    bookingEvent: {
      create: async args => { calls.push(["createEvent", args]); return args.data; },
    },
  };
  const prismaClient = {
    $transaction: async (callback, options) => {
      transactionOptions = options;
      return callback(tx);
    },
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  let preparedCurrent;
  const packages = [{ packageSequence: 1, packageCategory: "documents", weightGrams: 300 }];
  const result = await repository.updateDraftWithEvent("booking_1", "sender_1", {
    actorUserId: "sender_1",
    expectedUpdatedAt: current.updatedAt,
    prepare: async (transaction, booking) => {
      assert.equal(transaction, tx);
      preparedCurrent = booking;
      return { data: { pickupAddress: "Updated sender address", updatedAt: new Date("2027-01-01T10:01:00.000Z") }, packages, metadata: { packageCount: 1 } };
    },
  });

  assert.equal(result.booking, updatedBooking);
  assert.equal(preparedCurrent, current);
  assert.equal(transactionOptions.isolationLevel, "Serializable");
  assert.equal(calls.find(call => call[0] === "deletePackages")[1].where.parcelBookingId, "booking_1");
  assert.deepEqual(calls.find(call => call[0] === "createPackages")[1].data[0], { ...packages[0], parcelBookingId: "booking_1" });
  assert.deepEqual(calls.find(call => call[0] === "supersedeQuotes")[1], {
    where: { parcelBookingId: "booking_1", status: "OFFERED" },
    data: { status: "SUPERSEDED" },
  });
  const event = calls.find(call => call[0] === "createEvent")[1].data;
  assert.equal(event.eventType, "PARCEL_BOOKING_DRAFT_UPDATED");
  assert.equal(event.fromStatus, "DRAFT");
  assert.equal(event.toStatus, "DRAFT");
  assert.equal(event.actorUserId, "sender_1");
});

test("repository replays the same draft replacement even after the booking advances", async () => {
  const current = draft({
    status: "AWAITING_PARTNER_ASSIGNMENT",
    events: [{ metadata: { payloadHash: "same-payload-hash" } }],
    parcelPackages: [{ packageSequence: 1, packageCategory: "documents" }],
  });
  let changed = false;
  const prismaClient = {
    $transaction: async callback => callback({
      parcelBooking: { findFirst: async () => current },
      parcelBookingPackage: { deleteMany: async () => { changed = true; } },
      shipmentQuote: { updateMany: async () => { changed = true; } },
    }),
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.updateDraftWithEvent("booking_1", "sender_1", {
    actorUserId: "sender_1",
    payloadHash: "same-payload-hash",
    expectedUpdatedAt: new Date("2026-12-31T10:00:00.000Z"),
    prepare: async () => { changed = true; return {}; },
  });
  assert.equal(result.booking, current);
  assert.equal(result.replay, true);
  assert.equal(changed, false);
});

test("repository rejects a stale client version without mutating the draft", async () => {
  const current = draft();
  let changed = false;
  const prismaClient = {
    $transaction: async callback => callback({
      parcelBooking: { findFirst: async () => current },
      parcelBookingPackage: { deleteMany: async () => { changed = true; } },
      shipmentQuote: { updateMany: async () => { changed = true; } },
    }),
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.updateDraftWithEvent("booking_1", "sender_1", {
    actorUserId: "sender_1",
    payloadHash: "different-payload-hash",
    expectedUpdatedAt: new Date("2026-01-01T10:00:00.000Z"),
    prepare: async () => { changed = true; return {}; },
  });
  assert.equal(result.conflict.code, "BOOKING_VERSION_CONFLICT");
  assert.equal(changed, false);
});

test("repository hides non-owned drafts and does not run update preparation", async () => {
  let prepared = false;
  const prismaClient = {
    $transaction: async callback => callback({
      parcelBooking: { findFirst: async () => null },
    }),
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.updateDraftWithEvent("booking_1", "other_sender", {
    actorUserId: "other_sender",
    prepare: async () => { prepared = true; return {}; },
  });
  assert.deepEqual(result, { notFound: true });
  assert.equal(prepared, false);
});

test("repository refuses drafts with execution/payment activity before changing packages or quotes", async () => {
  const current = draft({ deliveryLegs: [{ id: "leg_1" }] });
  let changed = false;
  const prismaClient = {
    $transaction: async callback => callback({
      parcelBooking: { findFirst: async () => current },
      parcelBookingPackage: { deleteMany: async () => { changed = true; } },
      shipmentQuote: { updateMany: async () => { changed = true; } },
    }),
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.updateDraftWithEvent("booking_1", "sender_1", {
    actorUserId: "sender_1",
    prepare: async () => { changed = true; return {}; },
  });
  assert.equal(result.conflict.code, "BOOKING_NOT_EDITABLE");
  assert.equal(changed, false);
});

test("draft update service serializes the updated booking and preserves ownership boundaries", async () => {
  const booking = {
    id: "booking_1", publicReference: "LH-PCL-ABC123", status: "DRAFT", paymentStatus: "INITIALIZED",
    currency: "NGN", pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-a",
    pickupAddress: "Updated sender address", pickupLatitude: 6.5, pickupLongitude: 3.4,
    destinationAddress: "Destination address", destinationLatitude: 6.6, destinationLongitude: 3.5,
    recipientName: "Recipient", recipientPhone: "+2348012345678",
    parcelPackages: [{ id: "package_1", packageSequence: 1, packageCategory: "documents", weightGrams: 300, declaredValueMinor: null }],
    connectionFeeMinor: 0n, otherChargesMinor: 0n, createdAt: new Date(), updatedAt: new Date(),
  };
  let args;
  const service = createParcelBookingsService({
    repository: {
      updateDraftWithEvent: async (...values) => { args = values; return { booking }; },
    },
  });
  const expectedUpdatedAt = new Date("2027-01-01T10:00:00.000Z");
  const result = await service.updateDraft({ bookingId: "booking_1", senderId: "sender_1", input: validBooking, expectedUpdatedAt });
  assert.equal(args[0], "booking_1");
  assert.equal(args[1], "sender_1");
  assert.equal(args[2].actorUserId, "sender_1");
  assert.equal(args[2].expectedUpdatedAt, expectedUpdatedAt);
  assert.equal(typeof args[2].payloadHash, "string");
  assert.equal(args[2].payloadHash.length, 64);
  assert.equal(typeof args[2].prepare, "function");
  assert.equal(result.booking.id, "booking_1");
  assert.equal(result.booking.senderHandoffMode, "HUB_DROP_OFF");
  assert.equal("senderId" in result.booking, false);
  assert.equal("pricingSnapshot" in result.booking, false);
});

test("draft update controller maps owner-missing and editability conflicts to safe responses", async () => {
  let result = { notFound: true };
  const controller = createParcelBookingsController({
    service: { updateDraft: async () => result },
  });
  const req = { validated: { params: { bookingId: "booking_1" }, body: validBooking }, user: { id: "sender_1" } };
  const missing = response();
  await assert.rejects(controller.updateDraft(req, missing));
  result = { conflict: { code: "BOOKING_NOT_EDITABLE", message: "Draft cannot be edited." } };
  const conflictResponse = response();
  await controller.updateDraft(req, conflictResponse);
  assert.equal(conflictResponse.statusCode, 409);
  assert.deepEqual(conflictResponse.body, { success: false, error: result.conflict });
});
