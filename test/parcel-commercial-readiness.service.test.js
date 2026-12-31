import test from "node:test";
import assert from "node:assert/strict";
import { createParcelCommercialReadinessService } from "../src/modules/partner-pricing/parcel-commercial-readiness.service.js";

function makeHarness({ booking, scopedRules = [], globalRules = [], partners = 0, agreements = 0, rateCards = 0, rates = [] }) {
  const tx = {
    parcelBooking: { findUnique: async () => booking },
    pricingRule: { findMany: async ({ where }) => where.serviceZoneId === null ? globalRules : scopedRules },
    transportPartner: { count: async () => partners },
    partnerAgreement: { count: async () => agreements },
    partnerRateCard: { count: async () => rateCards },
    partnerRate: { findMany: async () => rates },
  };
  return createParcelCommercialReadinessService({
    prismaClient: { $transaction: callback => callback(tx) },
    clock: () => new Date("2026-12-31T12:00:00.000Z"),
  });
}

const booking = {
  id: "booking-1", publicReference: "LH-TEST", status: "DRAFT", currency: "NGN",
  pickupServiceZoneId: "zone-origin", destinationServiceZoneId: "zone-destination",
  pickupStateId: null, pickupLgaId: null, destinationStateId: null, destinationLgaId: null,
  parcelPackages: [{ id: "package-1", packageSequence: 1, packageCategory: "clothing", weightGrams: 20000,
    lengthMm: null, widthMm: null, heightMm: null }],
};

test("readiness reports connection fee, partner onboarding, agreement, rate card and coverage blockers independently", async () => {
  const service = makeHarness({ booking });
  const result = await service.assessBooking({ bookingId: "booking-1" });
  assert.equal(result.readiness, "BLOCKED");
  assert.equal(result.platformConnectionFee.blocker, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(result.partnerPrerequisites.partnerOnboarding.status, "NO_VERIFIED_PARTNER");
  assert.equal(result.partnerPrerequisites.activeAgreement.status, "NO_ACTIVE_AGREEMENT");
  assert.equal(result.partnerPrerequisites.activeRateCard.status, "NO_ACTIVE_RATE_CARD");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.status, "NO_COVERAGE");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.packageCoverage[0].status, "MISSING");
});

test("readiness accepts a global connection fee and one active rate card covering every package", async () => {
  const fee = { id: "fee-1", version: 2, fixedConnectionFeeMinor: 2500n,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const rate = {
    id: "rate-1", rateCardId: "card-1", parcelCategory: "clothing", minWeightGrams: 0,
    maxWeightGrams: 30000, maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
    rateCard: { agreement: { id: "agreement-1", partnerId: "partner-1" } },
  };
  const secondPartnerRate = {
    ...rate, id: "rate-2", rateCardId: "card-2",
    rateCard: { agreement: { id: "agreement-2", partnerId: "partner-2" } },
  };
  const service = makeHarness({ booking, globalRules: [fee], partners: 2, agreements: 2, rateCards: 2, rates: [rate, secondPartnerRate] });
  const result = await service.assessBooking({ bookingId: "booking-1" });
  assert.equal(result.platformConnectionFee.status, "READY");
  assert.equal(result.platformConnectionFee.scope, "GLOBAL_FALLBACK");
  assert.equal(result.platformConnectionFee.fixedConnectionFeeMinor, "2500");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.status, "READY");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.completeRateCardCount, 2);
  assert.equal(result.partnerPrerequisites.routeRateCoverage.packageCoverage[0].status, "COVERED");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.packageCoverage[0].coveringRateCardCount, 2);
  assert.equal(result.readiness, "READY");
});

test("future connection-fee rules are reported with their effective date but do not unblock readiness", async () => {
  const future = { id: "future-fee", version: 4, fixedConnectionFeeMinor: 4000n,
    effectiveFrom: new Date("2027-01-05T00:00:00Z"), effectiveUntil: null };
  const service = makeHarness({ booking, scopedRules: [future] });
  const result = await service.assessBooking({ bookingId: "booking-1" });
  assert.equal(result.platformConnectionFee.status, "NOT_YET_EFFECTIVE");
  assert.equal(result.platformConnectionFee.ruleId, "future-fee");
  assert.equal(result.platformConnectionFee.blocker, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(result.readiness, "BLOCKED");
});

test("origin-zone connection fee takes precedence over a global fallback", async () => {
  const scoped = { id: "zone-fee", version: 3, fixedConnectionFeeMinor: 3000n,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const global = { id: "global-fee", version: 1, fixedConnectionFeeMinor: 1500n,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"), effectiveUntil: null };
  const service = makeHarness({ booking, scopedRules: [scoped], globalRules: [global] });
  const result = await service.assessBooking({ bookingId: "booking-1" });
  assert.equal(result.platformConnectionFee.ruleId, "zone-fee");
  assert.equal(result.platformConnectionFee.scope, "ORIGIN_SERVICE_ZONE");
});

test("package coverage distinguishes missing weight from a missing partner rate", async () => {
  const unmeasuredBooking = { ...booking, parcelPackages: [{ ...booking.parcelPackages[0], weightGrams: null }] };
  const service = makeHarness({ booking: unmeasuredBooking });
  const result = await service.assessBooking({ bookingId: "booking-1" });
  assert.equal(result.partnerPrerequisites.routeRateCoverage.packageCoverage[0].status, "REQUIRES_MEASUREMENT");
  assert.equal(result.partnerPrerequisites.routeRateCoverage.packageCoverage[0].blocker, "PACKAGE_WEIGHT_REQUIRED");
});

test("missing booking is reported without running commercial queries", async () => {
  const service = makeHarness({ booking: null });
  const result = await service.assessBooking({ bookingId: "missing" });
  assert.equal(result.notFound, true);
});
