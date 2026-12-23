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


test("integration quote accepts complete canonical State/LGA endpoint identities", () => {
  const result = integrationQuoteCreateSchema.safeParse({
    ...base,
    pickupStateId: "state-a",
    pickupLgaId: "lga-a",
    destinationStateId: "state-b",
    destinationLgaId: "lga-b",
  });
  assert.equal(result.success, true);
});

test("integration quote rejects partial canonical endpoint identity", () => {
  for (const partial of [
    { pickupStateId: "state-a" },
    { pickupStateId: "state-a", pickupLgaId: "lga-a" },
    { pickupStateId: "state-a", pickupLgaId: "lga-a", destinationStateId: "state-b" },
  ]) {
    assert.equal(integrationQuoteCreateSchema.safeParse({ ...base, ...partial }).success, false);
  }
});

test("integration quote rejects identical pickup and destination LGAs in canonical mode", () => {
  assert.equal(integrationQuoteCreateSchema.safeParse({
    ...base,
    pickupStateId: "state-a", pickupLgaId: "lga-a",
    destinationStateId: "state-a", destinationLgaId: "lga-a",
  }).success, false);
});
