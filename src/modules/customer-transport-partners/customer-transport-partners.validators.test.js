import test from "node:test";
import assert from "node:assert/strict";
import { comparePricesSchema, publicProfileInputSchema } from "./customer-transport-partners.validators.js";

const validComparison = {
  pickup: { latitude: 6.5244, longitude: 3.3792 },
  destination: { latitude: 9.0765, longitude: 7.3986 },
  packages: [{ packageCategory: "DOCUMENT", weightGrams: 250 }],
};

test("price comparison accepts a complete package and coordinate payload", () => {
  const parsed = comparePricesSchema.parse(validComparison);
  assert.equal(parsed.currency, "NGN");
  assert.equal(parsed.packages.length, 1);
});

test("price comparison rejects incomplete dimensions", () => {
  const parsed = comparePricesSchema.safeParse({
    ...validComparison,
    packages: [{ packageCategory: "BOX", weightGrams: 500, lengthMm: 20 }],
  });
  assert.equal(parsed.success, false);
});

test("price comparison rejects missing weight and more than ten packages", () => {
  assert.equal(comparePricesSchema.safeParse({
    ...validComparison,
    packages: [{ packageCategory: "BOX" }],
  }).success, false);
  assert.equal(comparePricesSchema.safeParse({
    ...validComparison,
    packages: Array.from({ length: 11 }, () => ({ packageCategory: "BOX", weightGrams: 500 })),
  }).success, false);
});

test("public listing requires explicit partner consent and a useful description", () => {
  const base = { displayName: "Example Transport", description: "A verified parcel transport operator serving regional corridors.", consent: true };
  assert.equal(publicProfileInputSchema.safeParse(base).success, true);
  assert.equal(publicProfileInputSchema.safeParse({ ...base, consent: false }).success, false);
  assert.equal(publicProfileInputSchema.safeParse({ ...base, description: "Short" }).success, false);
  assert.equal(publicProfileInputSchema.safeParse({ ...base, websiteUrl: "http://example.com" }).success, false);
});

test("price comparison accepts all four canonical endpoint State/LGA identifiers", () => {
  const parsed = comparePricesSchema.parse({
    ...validComparison,
    pickupStateId: "state-lagos",
    pickupLgaId: "lga-ikeja",
    destinationStateId: "state-fct",
    destinationLgaId: "lga-amac",
  });
  assert.equal(parsed.pickupStateId, "state-lagos");
  assert.equal(parsed.destinationLgaId, "lga-amac");
});

test("price comparison rejects partial canonical endpoint identity", () => {
  assert.equal(comparePricesSchema.safeParse({
    ...validComparison,
    pickupStateId: "state-lagos",
    pickupLgaId: "lga-ikeja",
  }).success, false);
  assert.equal(comparePricesSchema.safeParse({
    ...validComparison,
    pickupStateId: "state-lagos",
    pickupLgaId: "lga-ikeja",
    destinationStateId: "state-fct",
  }).success, false);
});

test("price comparison retains coordinate-only compatibility when all canonical IDs are omitted", () => {
  assert.equal(comparePricesSchema.safeParse(validComparison).success, true);
});
