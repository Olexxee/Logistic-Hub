import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsRepository } from "../src/modules/parcels/parcel-bookings.repository.js";

test("customer tracking repository scopes the read by booking ID and sender ownership", async () => {
  let args;
  const prismaClient = {
    parcelBooking: {
      findFirst: async input => { args = input; return null; },
    },
  };
  const repository = createParcelBookingsRepository({ prismaClient });
  const result = await repository.findCustomerTrackingByBookingId("booking_1", "sender_1");

  assert.equal(result, null);
  assert.deepEqual(args.where, { id: "booking_1", senderId: "sender_1" });
  assert.equal(args.select.events.take, 100);
  assert.equal(args.select.deliveryLegs.orderBy.sequence, "asc");
  assert.deepEqual(args.select.custodyHandovers.where, {
    status: "CONFIRMED",
    confirmedAt: { not: null },
  });
  assert.deepEqual(args.select.hubIntakeRecords.where, {
    receivedAt: { not: null },
    status: "RECEIVED",
  });
  assert.equal(args.select.pricingSnapshot, true);
  assert.equal(args.select.events.select.metadata, undefined);
  assert.equal(args.select.custodyHandovers.select.evidence, undefined);
});
