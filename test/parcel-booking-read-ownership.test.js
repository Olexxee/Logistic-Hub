import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsRepository } from "../src/modules/parcels/parcel-bookings.repository.js";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";

test("customer tracking repository lookup is scoped to both booking and sender", async () => {
  let query;
  const repository = createParcelBookingsRepository({
    prismaClient: {
      parcelBooking: {
        findFirst: async args => { query = args; return null; },
      },
    },
  });

  const result = await repository.findCustomerTrackingByBookingId("booking_1", "sender_1");

  assert.equal(result, null);
  assert.deepEqual(query.where, { id: "booking_1", senderId: "sender_1" });
  assert.equal(query.select.pickupAddress, undefined);
  assert.equal(query.select.destinationAddress, undefined);
  assert.equal(query.select.recipientPhone, undefined);
  assert.equal(query.select.pickupLatitude, undefined);
  assert.equal(query.select.destinationLatitude, undefined);
});

test("customer tracking service passes the authenticated sender identity to its repository", async () => {
  let lookup;
  const service = createParcelBookingsService({
    prismaClient: {},
    repository: {
      findCustomerTrackingByBookingId: async (bookingId, senderId) => {
        lookup = { bookingId, senderId };
        return null;
      },
    },
  });

  const result = await service.getCustomerTracking({ bookingId: "booking_1", userId: "sender_1" });

  assert.equal(result, null);
  assert.deepEqual(lookup, { bookingId: "booking_1", senderId: "sender_1" });
});

test("a non-owner cannot read delivery legs and the leg repository is not queried", async () => {
  let deliveryLegsRead = false;
  const service = createParcelBookingsService({
    prismaClient: {},
    repository: {
      findById: async () => ({ id: "booking_1", senderId: "owner_1" }),
      findDeliveryLegsByBookingId: async () => {
        deliveryLegsRead = true;
        return [];
      },
    },
  });

  await assert.rejects(
    service.listVisibleDeliveryLegs({
      bookingId: "booking_1",
      user: { id: "other_user", role: "CUSTOMER" },
    }),
    error => error.statusCode === 403,
  );
  assert.equal(deliveryLegsRead, false);
});

test("a non-owner cannot read the serialized parcel booking resource", async () => {
  const service = createParcelBookingsService({
    prismaClient: {},
    repository: {
      findById: async () => ({ id: "booking_1", senderId: "owner_1" }),
    },
  });

  await assert.rejects(
    service.getVisibleBooking({
      bookingId: "booking_1",
      user: { id: "other_user", role: "CUSTOMER" },
    }),
    error => error.statusCode === 403,
  );
});
