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
