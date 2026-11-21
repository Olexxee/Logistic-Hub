import test from "node:test";
import assert from "node:assert/strict";
import { assessEndToEndPartnerRates } from "../src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js";

const now = new Date("2026-11-15T12:00:00.000Z");
const packages = [
  { id: "pkg-1", externalPackageRef: "box-1", packageCategory: "other", weightGrams: 500 },
  { id: "pkg-2", externalPackageRef: "box-2", packageCategory: "other", weightGrams: 1500 },
];

function rate({ id, cardId, weightMin = 1, weightMax = 2000, amount, transit = 120, partnerId = "partner-1", partnerName = "Carrier" }) {
  return {
    id, rateCardId: cardId, parcelCategory: "other", minWeightGrams: weightMin, maxWeightGrams: weightMax,
    maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
    transportChargeMinor: BigInt(amount), estimatedTransitMinutes: transit,
    rateCard: {
      id: cardId, version: 2, agreementId: `agreement-${cardId}`,
      agreement: { partnerId, partner: { id: partnerId, displayName: partnerName } },
    },
  };
}

function harness({ rates = [], pricingRules = [{ id: "rule-zone", version: 4, serviceZoneId: "zone-a", fixedConnectionFeeMinor: 300n }] } = {}) {
  const calls = { pricing: [], rates: [] };
  const tx = {
    pricingRule: { findMany: async args => { calls.pricing.push(args); return pricingRules; } },
    partnerRate: { findMany: async args => { calls.rates.push(args); return rates; } },
  };
  return { tx, calls };
}

const input = {
  originServiceZoneId: "zone-a",
  destinationServiceZoneId: "zone-b",
  packages,
  currency: "NGN",
  now,
};

test("shared partner assessment chooses the lowest complete eligible rate card deterministically", async () => {
  const { tx, calls } = harness({
    rates: [
      rate({ id: "a-1", cardId: "card-a", weightMin: 1, weightMax: 1000, amount: 1200 }),
      rate({ id: "a-2", cardId: "card-a", weightMin: 1001, weightMax: 2000, amount: 1800 }),
      rate({ id: "b-1", cardId: "card-b", weightMin: 1, weightMax: 1000, amount: 1000, partnerId: "partner-2", partnerName: "Second carrier" }),
      rate({ id: "b-2", cardId: "card-b", weightMin: 1001, weightMax: 2000, amount: 1400, partnerId: "partner-2", partnerName: "Second carrier" }),
    ],
  });
  const result = await assessEndToEndPartnerRates({ tx, ...input });

  assert.equal(result.status, "QUOTED");
  assert.equal(result.options.length, 2);
  assert.equal(result.options[0].rateCardId, "card-b");
  assert.equal(result.options[0].transportChargeMinor, 2400n);
  assert.equal(result.options[0].platformChargeMinor, 300n);
  assert.equal(result.options[0].totalCustomerChargeMinor, 2700n);
  assert.equal(result.options[0].partnerName, "Second carrier");
  assert.deepEqual(result.options[0].packageRateSnapshot.map(item => item.packageRef), ["box-1", "box-2"]);
  assert.equal(result.pricingRuleId, "rule-zone");
  assert.equal(calls.pricing.length, 1);
  assert.equal(calls.rates[0].where.originServiceZoneId, "zone-a");
  assert.equal(calls.rates[0].where.destinationServiceZoneId, "zone-b");
});

test("a rate card that covers only some packages is excluded rather than partially quoted", async () => {
  const { tx } = harness({
    rates: [
      rate({ id: "partial-1", cardId: "partial-card", amount: 1000, weightMax: 1000 }),
    ],
  });
  const result = await assessEndToEndPartnerRates({ tx, ...input });
  assert.equal(result.status, "NO_COVERAGE");
  assert.deepEqual(result.options, []);
});

test("ambiguous package matches invalidate that entire rate card", async () => {
  const { tx } = harness({
    rates: [
      rate({ id: "duplicate-1", cardId: "duplicate-card", amount: 1000 }),
      rate({ id: "duplicate-2", cardId: "duplicate-card", amount: 1100 }),
    ],
  });
  const result = await assessEndToEndPartnerRates({ tx, ...input });
  assert.equal(result.status, "NO_COVERAGE");
});

test("missing weight returns measurement-required without querying pricing", async () => {
  const { tx, calls } = harness({ rates: [rate({ id: "rate-1", cardId: "card-a", amount: 1000 })] });
  const result = await assessEndToEndPartnerRates({
    ...input, tx, packages: [{ ...packages[0], weightGrams: null }],
  });
  assert.equal(result.status, "REQUIRES_MEASUREMENT");
  assert.equal(calls.pricing.length, 0);
  assert.equal(calls.rates.length, 0);
});

test("missing platform connection fee fails closed before partner-rate lookup", async () => {
  const { tx, calls } = harness({ pricingRules: [], rates: [rate({ id: "rate-1", cardId: "card-a", amount: 1000 })] });
  const result = await assessEndToEndPartnerRates({ tx, ...input });
  assert.equal(result.status, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(calls.rates.length, 0);
});
