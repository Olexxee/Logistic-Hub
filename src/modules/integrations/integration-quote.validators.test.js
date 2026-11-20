import test from "node:test";
import assert from "node:assert/strict";
import { integrationQuoteCreateSchema } from "./integration-quote.validators.js";

const base = {
  billingAgreementReference: "marketplace-default",
  externalReference: "order-1",
  pickupAddress: "Warehouse address",
  pickup: { latitude: 6.5, longitude: 3.3 },
  destinationAddress: "Recipient address",
  destination: { latitude: 7.4, longitude: 3.9 },
  recipientName: "Recipient",
  recipientPhone: "08012345678",
  packages: [{ packageCategory: "documents", weightGrams: 500 }],
};

test("integration quote accepts supported package categories only", () => {
  for (const packageCategory of ["documents", "clothing", "electronics", "other"]) {
    assert.equal(integrationQuoteCreateSchema.safeParse({
      ...base, packages: [{ packageCategory, weightGrams: 500 }],
    }).success, true, packageCategory);
  }
  for (const packageCategory of ["food", "fragile", "box", "DOCUMENTS"]) {
    assert.equal(integrationQuoteCreateSchema.safeParse({
      ...base, packages: [{ packageCategory, weightGrams: 500 }],
    }).success, false, packageCategory);
  }
});
