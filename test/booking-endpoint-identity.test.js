import test from "node:test";
import assert from "node:assert/strict";
import { createBookingEndpointIdentity } from "../src/modules/geography/booking-endpoint-identity.js";

test("booking endpoint identity persists canonical State and LGA IDs for both endpoints", () => {
  const identity = createBookingEndpointIdentity({
    pickup: { stateId: "state-a", lgaId: "lga-a" },
    destination: { stateId: "state-b", lgaId: "lga-b" },
  });

  assert.deepEqual(identity, {
    pickupStateId: "state-a",
    pickupLgaId: "lga-a",
    destinationStateId: "state-b",
    destinationLgaId: "lga-b",
  });
});

test("booking endpoint identity fails closed when pickup geography is incomplete", () => {
  assert.throws(
    () => createBookingEndpointIdentity({
      pickup: { stateId: "state-a", lgaId: null },
      destination: { stateId: "state-b", lgaId: "lga-b" },
    }),
    error => error.code === "BOOKING_ADMINISTRATIVE_IDENTITY_REQUIRED",
  );
});

test("booking endpoint identity fails closed when destination geography is missing", () => {
  assert.throws(
    () => createBookingEndpointIdentity({
      pickup: { stateId: "state-a", lgaId: "lga-a" },
      destination: null,
    }),
    error => error.code === "BOOKING_ADMINISTRATIVE_IDENTITY_REQUIRED",
  );
});
