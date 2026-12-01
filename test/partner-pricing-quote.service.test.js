import test from "node:test";
import assert from "node:assert/strict";
import { createPartnerQuoteService } from "../src/modules/partner-pricing/partner-pricing.quote.service.js";

const now = new Date("2026-12-01T12:00:00.000Z");

function makeBooking(overrides = {}) {
  return {
    id: "booking-1",
    status: "DRAFT",
    currency: "NGN",
    pickupServiceZoneId: "zone-origin",
    destinationServiceZoneId: "zone-destination",
    parcelCategory: "BOX",
    parcelSize: "MEDIUM",
    parcelPackages: [{
      id: "package-1", externalPackageRef: null, packageCategory: "BOX",
      weightGrams: 500, lengthMm: null, widthMm: null, heightMm: null,
    }],
    ...overrides,
  };
}

function makeRepository(overrides = {}) {
  const calls = [];
  const repository = {
    calls,
    transaction: async callback => callback({}),
    findBookingForQuote: async () => overrides.booking ?? makeBooking(),
    lockDraftBooking: async () => ({ count: overrides.lockCount ?? 1 }),
    findEligiblePartnerRate: async () => overrides.rate ?? null,
    findPartnerAgreement: async () => overrides.agreement ?? {
      id: "agreement-1",
      partnerId: "partner-1",
      status: "ACTIVE",
      currency: "NGN",
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveUntil: null,
      partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
    },
    findLatestQuoteVersion: async () => ({ version: 2 }),
    supersedeOfferedQuotes: async () => { calls.push("supersede"); },
    createShipmentQuote: async data => {
      calls.push(["create", data]);
      return { id: "quote-1", ...data };
    },
  };
  return Object.assign(repository, overrides.repository ?? {});
}

test("manual partner quote snapshots route, charge components, reason and next version", async () => {
  const repository = makeRepository();
  const service = createPartnerQuoteService({
    prismaClient: {},
    repository,
    clock: () => now,
    resolveRoute: async ({ booking }) => ({ routeMode: "LOCAL_DIRECT", legs: [{ sequence: 1 }], bookingId: booking.id }),
    buildRouteSnapshot: (_booking, route) => ({ routeMode: route.routeMode, legs: route.legs }),
  });
  const result = await service.issueQuote({
    bookingId: "booking-1",
    input: {
      partnerAgreementId: "agreement-1",
      transportChargeMinor: "1200",
      collectionChargeMinor: "100",
      hubHandlingChargeMinor: "50",
      destinationDeliveryChargeMinor: "75",
      platformChargeMinor: "25",
      otherChargesMinor: "10",
      expiresInMinutes: 60,
      reason: "Approved manual partner charge",
    },
  });
  assert.equal(result.quote.version, 3);
  assert.equal(result.quote.totalCustomerChargeMinor, 1460n);
  assert.equal(result.quote.status, "OFFERED");
  assert.equal(result.quote.chargeBreakdown.manualQuoteReason, "Approved manual partner charge");
  assert.equal(result.quote.inputSnapshot.routeSnapshot.routeMode, "LOCAL_DIRECT");
  assert.deepEqual(repository.calls[0], "supersede");
  assert.equal(repository.calls[1][0], "create");
});

test("partner quote is rejected when booking is no longer a draft", async () => {
  const repository = makeRepository({ booking: makeBooking({ status: "MATCHING" }) });
  const service = createPartnerQuoteService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.issueQuote({
    bookingId: "booking-1",
    input: { partnerAgreementId: "agreement-1", transportChargeMinor: "1200", reason: "Manual quote" },
  });
  assert.equal(result.conflict, "A partner quote can only be issued while the booking is still a draft.");
  assert.equal(repository.calls.length, 0);
});

test("quote version allocation stops when the draft booking compare-and-set loses", async () => {
  const repository = makeRepository({ lockCount: 0 });
  const service = createPartnerQuoteService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.issueQuote({
    bookingId: "booking-1",
    input: { partnerAgreementId: "agreement-1", transportChargeMinor: "1200", reason: "Manual quote" },
  });
  assert.equal(result.conflict, "The booking changed while the partner quote was being issued.");
  assert.equal(repository.calls.length, 0);
});

test("manual quote requires an active verified agreement in the booking currency", async () => {
  const repository = makeRepository({
    agreement: {
      id: "agreement-1",
      partnerId: "partner-1",
      status: "ACTIVE",
      currency: "USD",
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveUntil: null,
      partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
    },
  });
  const service = createPartnerQuoteService({ prismaClient: {}, repository, clock: () => now });
  const result = await service.issueQuote({
    bookingId: "booking-1",
    input: { partnerAgreementId: "agreement-1", transportChargeMinor: "1200", reason: "Manual quote" },
  });
  assert.equal(result.invalidManualAgreement, true);
  assert.equal(repository.calls.length, 0);
});

test("a contracted rate must fit the booking package and route", async () => {
  const repository = makeRepository({
    rate: {
      id: "rate-1",
      transportChargeMinor: 1200n,
      rateCard: { agreementId: "agreement-1", currency: "NGN", agreement: { partnerId: "partner-1" } },
    },
  });
  const service = createPartnerQuoteService({
    prismaClient: {}, repository, clock: () => now, fitsPackage: () => false,
  });
  const result = await service.issueQuote({
    bookingId: "booking-1",
    input: { partnerRateId: "rate-1", collectionChargeMinor: "0", hubHandlingChargeMinor: "0", destinationDeliveryChargeMinor: "0", platformChargeMinor: "0", otherChargesMinor: "0", expiresInMinutes: 60 },
  });
  assert.equal(result.invalidRate, true);
  assert.equal(repository.calls.length, 0);
});
