import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsController } from "../src/modules/parcels/parcel-bookings.controller.js";
import { createParcelBookingsRepository } from "../src/modules/parcels/parcel-bookings.repository.js";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";
import { validateParcelBookingIdempotencyRecovery } from "../src/modules/parcels/parcel-bookings.validators.js";

function validate(key) {
  const req = { get: name => name === "Idempotency-Key" ? key : undefined };
  let error = null;
  validateParcelBookingIdempotencyRecovery(req, null, value => { error = value ?? null; });
  return { req, error };
}

test("idempotency recovery validator accepts a valid header and stores only the parsed key", () => {
  const { req, error } = validate("parcel-draft-2026-0001");
  assert.equal(error, null);
  assert.equal(req.validated.idempotencyKey, "parcel-draft-2026-0001");
});

test("idempotency recovery validator rejects missing, malformed and oversized keys", () => {
  for (const key of [undefined, "short", "invalid key", "x".repeat(129)]) {
    const { error } = validate(key);
    assert.ok(error, String(key));
  }
});

test("repository recovery lookup scopes the idempotency key to the authenticated sender", async () => {
  let args;
  const expected = { id: "booking-1" };
  const prismaClient = {
    parcelBooking: {
      findFirst: async input => { args = input; return expected; },
    },
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.findByIdempotencyKeyForSender("parcel-draft-2026-0001", "sender-1");

  assert.equal(result, expected);
  assert.deepEqual(args.where, {
    idempotencyKey: "parcel-draft-2026-0001",
    senderId: "sender-1",
  });
  assert.deepEqual(args.include.parcelPackages.orderBy, { packageSequence: "asc" });
});

test("service returns a serialized booking for the owning sender without exposing idempotency metadata", async () => {
  const booking = {
    id: "booking-1",
    publicReference: "LH-PCL-ABC123",
    status: "DRAFT",
    paymentStatus: "INITIALIZED",
    currency: "NGN",
    pickupServiceZoneId: "zone-a",
    destinationServiceZoneId: "zone-b",
    pickupAddress: "Pickup address",
    pickupLatitude: 6.5,
    pickupLongitude: 3.4,
    pickupInstructions: null,
    destinationAddress: "Destination address",
    destinationLatitude: 6.6,
    destinationLongitude: 3.5,
    destinationInstructions: null,
    recipientName: "Recipient",
    recipientPhone: "+2348012345678",
    parcelCategory: null,
    parcelDescription: null,
    parcelSize: null,
    parcelPackages: [],
    declaredValueMinor: null,
    handlingInstructions: null,
    driverFareMinor: null,
    connectionFeeMinor: 0n,
    otherChargesMinor: 0n,
    customerPayableMinor: null,
    createdAt: new Date("2026-11-27T10:00:00.000Z"),
    updatedAt: new Date("2026-11-27T10:00:00.000Z"),
    idempotencyKey: "parcel-draft-2026-0001",
    idempotencyPayloadHash: "private-hash",
    senderId: "sender-1",
  };
  let lookup;
  const service = createParcelBookingsService({
    repository: {
      findByIdempotencyKeyForSender: async (idempotencyKey, senderId) => {
        lookup = { idempotencyKey, senderId };
        return booking;
      },
    },
  });

  const result = await service.getByIdempotencyKey({
    idempotencyKey: "parcel-draft-2026-0001",
    senderId: "sender-1",
  });

  assert.deepEqual(lookup, {
    idempotencyKey: "parcel-draft-2026-0001",
    senderId: "sender-1",
  });
  assert.equal(result.id, "booking-1");
  assert.equal(result.publicReference, "LH-PCL-ABC123");
  assert.equal("senderId" in result, false);
  assert.equal("idempotencyKey" in result, false);
  assert.equal("idempotencyPayloadHash" in result, false);
});

test("service returns no booking when the key is not owned by the authenticated sender", async () => {
  const service = createParcelBookingsService({
    repository: { findByIdempotencyKeyForSender: async () => null },
  });

  const result = await service.getByIdempotencyKey({
    idempotencyKey: "parcel-draft-2026-0001",
    senderId: "different-sender",
  });

  assert.equal(result, null);
});


function createResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("recovery controller marks successful responses as non-cacheable", async () => {
  const booking = { id: "booking-1" };
  let lookup;
  const controller = createParcelBookingsController({
    service: {
      getByIdempotencyKey: async input => {
        lookup = input;
        return booking;
      },
    },
  });
  const res = createResponse();

  await controller.getByIdempotencyKey({
    validated: { idempotencyKey: "parcel-draft-2026-0001" },
    user: { id: "sender-1" },
  }, res);

  assert.deepEqual(lookup, {
    idempotencyKey: "parcel-draft-2026-0001",
    senderId: "sender-1",
  });
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, data: booking });
});

test("recovery controller marks missing and non-owned responses as non-cacheable", async () => {
  const controller = createParcelBookingsController({
    service: { getByIdempotencyKey: async () => null },
  });
  const res = createResponse();

  await assert.rejects(controller.getByIdempotencyKey({
    validated: { idempotencyKey: "parcel-draft-2026-0001" },
    user: { id: "sender-1" },
  }, res));

  assert.equal(res.headers["Cache-Control"], "no-store");
});
