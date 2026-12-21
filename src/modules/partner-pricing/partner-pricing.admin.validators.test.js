import test from "node:test";
import assert from "node:assert/strict";
import { partnerRateInputSchema } from "./partner-pricing.admin.validators.js";

const base = {
  originServiceZoneId: "zone-a",
  destinationServiceZoneId: "zone-b",
  parcelCategory: "documents",
  minWeightGrams: 0,
  transportChargeMinor: "2500",
};

test("parcel partner rates accept only supported package categories", () => {
  for (const parcelCategory of ["documents", "clothing", "electronics", "other"]) {
    assert.equal(partnerRateInputSchema.safeParse({ ...base, parcelCategory }).success, true, parcelCategory);
  }
  for (const parcelCategory of ["food", "fragile", "BOX", "DOCUMENTS"]) {
    assert.equal(partnerRateInputSchema.safeParse({ ...base, parcelCategory }).success, false, parcelCategory);
  }
});

test("non-parcel partner services retain their own category vocabulary", () => {
  assert.equal(partnerRateInputSchema.safeParse({
    ...base, serviceType: "BUSINESS_LOGISTICS", parcelCategory: "palletized-freight",
  }).success, true);
});


test("partner rates accept a canonical corridor locator without legacy zone endpoints", () => {
  const result = partnerRateInputSchema.safeParse({
    geographicCorridorId: "corridor-1",
    parcelCategory: "documents",
    minWeightGrams: 0,
    transportChargeMinor: "2500",
  });
  assert.equal(result.success, true);
});

test("partner rate locators reject mixed, partial, and non-parcel canonical shapes", () => {
  assert.equal(partnerRateInputSchema.safeParse({
    ...base, geographicCorridorId: "corridor-1",
  }).success, false);
  assert.equal(partnerRateInputSchema.safeParse({
    originServiceZoneId: "zone-a", parcelCategory: "documents", transportChargeMinor: "2500",
  }).success, false);
  assert.equal(partnerRateInputSchema.safeParse({
    geographicCorridorId: "corridor-1", serviceType: "PASSENGER_RIDE",
    parcelCategory: "documents", transportChargeMinor: "2500",
  }).success, false);
});
