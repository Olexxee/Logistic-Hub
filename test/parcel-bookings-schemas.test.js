import test from "node:test";
import assert from "node:assert/strict";
import { assessParcelBookingLocationsSchema, createParcelBookingSchema, idempotencyKeySchema } from "../src/modules/parcels/parcel-bookings.schemas.js";

const validBooking = {
  pickupServiceZoneId: "zone_ikeja",
  destinationServiceZoneId: "zone_yaba",
  pickupAddress: "12 Allen Avenue, Ikeja, Lagos",
  pickup: { latitude: 6.6018, longitude: 3.3515 },
  destinationAddress: "10 Herbert Macaulay Way, Yaba, Lagos",
  destination: { latitude: 6.5095, longitude: 3.3711 },
  recipientName: "Recipient Name",
  recipientPhone: "+2348012345678",
  parcelCategory: "documents",
  parcelSize: "small",
};

test("parcel draft schema accepts a valid booking and rejects client-owned lifecycle fields", () => {
  assert.equal(createParcelBookingSchema.safeParse(validBooking).success, true);
  const { pickupServiceZoneId, destinationServiceZoneId, ...withoutZoneHints } = validBooking;
  assert.equal(createParcelBookingSchema.safeParse(withoutZoneHints).success, true);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, status: "COMPLETED" }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    pickup: { latitude: 95, longitude: 3.3 },
  }).success, false);
});

test("declared value is an integer minor-unit string, not a floating-point naira amount", () => {
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, declaredValueMinor: "12500" }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, declaredValueMinor: "125.50" }).success, false);
});

test("idempotency key requires a safe bounded value", () => {
  assert.equal(idempotencyKeySchema.safeParse("booking-create-0001").success, true);
  assert.equal(idempotencyKeySchema.safeParse("bad key").success, false);
  assert.equal(idempotencyKeySchema.safeParse("short").success, false);
});

test("canonical package payload accepts multiple declared packages with measurements", () => {
  const { parcelCategory, parcelDescription, parcelSize, ...base } = validBooking;
  const parsed = createParcelBookingSchema.safeParse({
    ...base,
    packages: [
      { packageCategory: "electronics", weightGrams: 1250, lengthMm: 240, widthMm: 180, heightMm: 90, declaredValueMinor: "250000" },
      { packageCategory: "documents", weightGrams: 300 },
    ],
  });
  assert.equal(parsed.success, true);
});

test("package dimensions are all-or-none and customer cannot set assessment metadata", () => {
  const { parcelCategory, parcelDescription, parcelSize, ...base } = validBooking;
  assert.equal(createParcelBookingSchema.safeParse({
    ...base,
    packages: [{ packageCategory: "electronics", lengthMm: 20 }],
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...base,
    packages: [{ packageCategory: "electronics", assessmentStatus: "MEASURED" }],
  }).success, false);
});

test("legacy single-package booking remains compatible and can include measurements", () => {
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, weightGrams: 500, lengthMm: 200, widthMm: 150, heightMm: 80,
  }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, weightGrams: 500, lengthMm: 200,
  }).success, false);
});


test("sender geography assertions require State and LGA IDs as a pair for each endpoint", () => {
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, pickupStateId: "state-a", pickupLgaId: "lga-a", destinationStateId: "state-b", destinationLgaId: "lga-b" }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, pickupStateId: "state-a" }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, destinationLgaId: "lga-b" }).success, false);
});

test("new parcel requests accept only the four supported contents categories", () => {
  for (const category of ["documents", "clothing", "electronics", "other"]) {
    assert.equal(createParcelBookingSchema.safeParse({
      ...validBooking,
      parcelCategory: category,
    }).success, true, category);
  }
  for (const category of ["food", "fragile", "box", "DOCUMENTS", "STANDARD"]) {
    assert.equal(createParcelBookingSchema.safeParse({
      ...validBooking,
      parcelCategory: category,
    }).success, false, category);
  }
  const { parcelCategory, parcelSize, ...base } = validBooking;
  assert.equal(createParcelBookingSchema.safeParse({
    ...base,
    packages: [{ packageCategory: "food", weightGrams: 500 }],
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...base,
    packages: [{ packageCategory: "fragile", weightGrams: 500 }],
  }).success, false);
});


test("address assessment accepts coordinates with paired administrative assertions only", () => {
  const valid = {
    pickup: { latitude: 6.6018, longitude: 3.3515 },
    destination: { latitude: 6.5095, longitude: 3.3711 },
    pickupStateId: "state-a",
    pickupLgaId: "lga-a",
    destinationStateId: "state-b",
    destinationLgaId: "lga-b",
  };
  assert.equal(assessParcelBookingLocationsSchema.safeParse(valid).success, true);
  assert.equal(assessParcelBookingLocationsSchema.safeParse({
    ...valid,
    pickupLgaId: undefined,
  }).success, false);
  assert.equal(assessParcelBookingLocationsSchema.safeParse({
    ...valid,
    destination: { latitude: 95, longitude: 3.3 },
  }).success, false);
  assert.equal(assessParcelBookingLocationsSchema.safeParse({
    ...valid,
    serviceable: true,
  }).success, false);
});

test("recipient handoff schema requires an exact hub selection only for hub collection", () => {
  assert.equal(createParcelBookingSchema.safeParse(validBooking).success, true);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination", recipientEmail: "recipient@example.com" }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, recipientHandoffMode: "HUB_COLLECTION" }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, recipientHandoffMode: "DOORSTEP_DELIVERY", recipientHubPointId: "hub-destination" }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({ ...validBooking, recipientHandoffMode: "UNKNOWN", recipientHubPointId: "hub-destination" }).success, false);
});

test("sender handoff schema requires an exact hub selection only for hub drop-off", () => {
  assert.equal(createParcelBookingSchema.safeParse(validBooking).success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-origin",
  }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, senderHandoffMode: "HUB_DROP_OFF",
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: "hub-origin",
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking, senderHandoffMode: "UNKNOWN", senderHubPointId: "hub-origin",
  }).success, false);
});

test("recipient identity supports self-recipient without client email override", () => {
  const parsed = createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientIsSender: true,
  });
  assert.equal(parsed.success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientIsSender: true,
    recipientEmail: "attacker@example.com",
  }).success, false);
});

test("recipient hub collection requires an email for a different recipient", () => {
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientHandoffMode: "HUB_COLLECTION",
    recipientHubPointId: "hub-destination",
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientHandoffMode: "HUB_COLLECTION",
    recipientHubPointId: "hub-destination",
    recipientEmail: "recipient@example.com",
  }).success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientHandoffMode: "HUB_COLLECTION",
    recipientHubPointId: "hub-destination",
    recipientIsSender: true,
  }).success, true);
});

test("recipient email is optional for doorstep delivery and must be a valid bounded address", () => {
  assert.equal(createParcelBookingSchema.safeParse(validBooking).success, true);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientEmail: "not-an-email",
  }).success, false);
  assert.equal(createParcelBookingSchema.safeParse({
    ...validBooking,
    recipientEmail: `${"a".repeat(310)}@example.com`,
  }).success, false);
});
