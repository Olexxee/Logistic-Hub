import { assessEndToEndPartnerRates } from "../src/modules/partner-pricing/end-to-end-partner-rate-assessment.service.js";
import test from "node:test";
import assert from "node:assert/strict";
import { buildPartnerRateEligibilityWhere, getRateCardPublishBlocker, isPositiveMinorAmount } from "../src/modules/partner-pricing/partner-pricing.routes.js";

test("transport charge must be a positive integer minor-unit amount", () => {
  assert.equal(isPositiveMinorAmount("1"), true);
  assert.equal(isPositiveMinorAmount(1200n), true);
  assert.equal(isPositiveMinorAmount("0"), false);
  assert.equal(isPositiveMinorAmount("-1"), false);
  assert.equal(isPositiveMinorAmount("12.5"), false);
  assert.equal(isPositiveMinorAmount("1000000000000000"), false);
});

test("partner rate selection is restricted to the booking route and parcel category", () => {
  const now = new Date("2026-10-29T12:00:00.000Z");
  const where = buildPartnerRateEligibilityWhere({
    pickupServiceZoneId: "zone-lagos-mainland",
    destinationServiceZoneId: "zone-lagos-island",
    parcelCategory: "documents",
  }, now);

  assert.equal(where.isActive, true);
  assert.equal(where.originServiceZoneId, "zone-lagos-mainland");
  assert.equal(where.destinationServiceZoneId, "zone-lagos-island");
  assert.equal(where.serviceType, "PARCEL_DELIVERY");
  assert.equal(where.parcelCategory, "documents");
  assert.equal(where.rateCard.status, "ACTIVE");
  assert.deepEqual(where.rateCard.effectiveFrom, { lte: now });
  assert.equal(where.rateCard.agreement.status, "ACTIVE");
  assert.deepEqual(where.rateCard.agreement.partner, {
    status: "ACTIVE",
    verificationStatus: "VERIFIED",
  });
});

test("rate-card publication requires an active verified partner, active agreement, dates, and rates", () => {
  const now = new Date("2026-10-29T12:00:00.000Z");
  const eligible = {
    status: "DRAFT",
    effectiveFrom: new Date("2026-10-01T00:00:00.000Z"),
    effectiveUntil: null,
    agreement: {
      status: "ACTIVE",
      effectiveFrom: new Date("2026-10-01T00:00:00.000Z"),
      effectiveUntil: null,
      partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
    },
    rates: [{ id: "rate-1" }],
  };

  assert.equal(getRateCardPublishBlocker(eligible, now), null);
  assert.equal(getRateCardPublishBlocker({ ...eligible, status: "ACTIVE" }, now), "NOT_DRAFT");
  assert.equal(getRateCardPublishBlocker({
    ...eligible,
    agreement: { ...eligible.agreement, partner: { status: "PENDING", verificationStatus: "VERIFIED" } },
  }, now), "PARTNER_AGREEMENT_INELIGIBLE");
  assert.equal(getRateCardPublishBlocker({
    ...eligible,
    effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
  }, now), "OUTSIDE_EFFECTIVE_DATES");
  assert.equal(getRateCardPublishBlocker({ ...eligible, rates: [] }, now), "NO_ACTIVE_RATES");
});

test("contracted partner assessment rejects non-registry categories before database lookup", async () => {
  let lookups = 0;
  const tx = {
    pricingRule: { findMany: async () => { lookups += 1; return []; } },
    partnerRate: { findMany: async () => { lookups += 1; return []; } },
  };
  await assert.rejects(() => assessEndToEndPartnerRates({
    tx,
    originServiceZoneId: "origin",
    destinationServiceZoneId: "destination",
    packages: [{ packageCategory: "fragile", weightGrams: 500 }],
    currency: "NGN",
    now: new Date("2026-11-20T12:00:00.000Z"),
  }), /category/);
  assert.equal(lookups, 0);
});

test("other does not wildcard-match a contracted electronics rate", async () => {
  const now = new Date("2026-11-20T12:00:00.000Z");
  const tx = {
    pricingRule: { findMany: async () => [{
      id: "connection-fee", serviceZoneId: "origin", version: 1, fixedConnectionFeeMinor: 100n,
    }] },
    partnerRate: { findMany: async () => [{
      id: "electronics-rate", rateCardId: "card-1", parcelCategory: "electronics",
      minWeightGrams: 1, maxWeightGrams: 1000, transportChargeMinor: 500n,
      estimatedTransitMinutes: 60,
      rateCard: {
        agreementId: "agreement-1", version: 1,
        agreement: { partnerId: "partner-1", partner: { displayName: "Carrier" } },
      },
    }] },
  };
  const result = await assessEndToEndPartnerRates({
    tx,
    originServiceZoneId: "origin",
    destinationServiceZoneId: "destination",
    packages: [{ packageCategory: "other", weightGrams: 500 }],
    currency: "NGN",
    now,
  });
  assert.equal(result.status, "NO_COVERAGE");
  assert.equal(result.options.length, 0);
});
