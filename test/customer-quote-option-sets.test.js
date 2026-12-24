import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";

test("persists every eligible partner rate-card option in one assessment group", async () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const booking = {
    id: "booking-1",
    senderId: "sender-1",
    status: "DRAFT",
    currency: "NGN",
    pickupServiceZoneId: "zone-a",
    destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4,
    pickupLongitude: 4.2,
    destinationLatitude: 7.5,
    destinationLongitude: 4.3,
    parcelPackages: [{
      id: "package-1",
      packageSequence: 1,
      externalPackageRef: "box-1",
      packageCategory: "DOCUMENT",
      weightGrams: 500,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
    }],
  };
  const created = [];
  const quoteUpdates = [];
  const bookingUpdates = [];
  const tx = {
    parcelBooking: {
      findUnique: async () => booking,
      updateMany: async args => { bookingUpdates.push(args); return { count: 1 }; },
    },
    shipmentQuote: {
      findFirst: async () => ({ version: 4 }),
      updateMany: async args => { quoteUpdates.push(args); return { count: 2 }; },
      create: async ({ data }) => {
        created.push(data);
        return {
          id: `quote-${data.version}`,
          ...data,
          offeredAt: now,
          acceptedAt: null,
        };
      },
    },
  };
  const route = {
    routeMode: "END_TO_END",
    origin: { serviceZoneId: "zone-a", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", latitude: 7.5, longitude: 4.3 },
    originHub: null,
    destinationHub: null,
    legs: [{
      sequence: 1,
      type: "INTERSTATE_TRANSPORT",
      originServiceZoneId: "zone-a",
      destinationServiceZoneId: "zone-b",
      originHubPointId: null,
      destinationHubPointId: null,
      originLatitude: 7.4,
      originLongitude: 4.2,
      destinationLatitude: 7.5,
      destinationLongitude: 4.3,
    }],
  };
  const options = [
    {
      rateCardId: "card-a",
      agreementId: "agreement-a",
      partnerId: "partner-a",
      partnerName: "Carrier A",
      partnerRateId: "rate-a",
      rateCardVersion: 2,
      transportChargeMinor: 1000n,
      platformChargeMinor: 200n,
      totalCustomerChargeMinor: 1200n,
      estimatedTransitMinutes: 90,
      packageRateSnapshot: [{ packageSequence: 1, rateId: "rate-a", rateVersion: 1 }],
    },
    {
      rateCardId: "card-b",
      agreementId: "agreement-b",
      partnerId: "partner-b",
      partnerName: "Carrier B",
      partnerRateId: "rate-b",
      rateCardVersion: 3,
      transportChargeMinor: 1300n,
      platformChargeMinor: 200n,
      totalCustomerChargeMinor: 1500n,
      estimatedTransitMinutes: 75,
      packageRateSnapshot: [{ packageSequence: 1, rateId: "rate-b", rateVersion: 3 }],
    },
  ];
  const service = createCustomerShipmentQuotesService({
    prismaClient: { $transaction: async work => work(tx) },
    clock: () => now,
    resolveZones: async () => ({
      pickupServiceZoneId: "zone-a",
      destinationServiceZoneId: "zone-b",
    }),
    resolveRoute: async () => route,
    assessPartnerRates: async () => ({
      status: "QUOTED",
      pricingRuleId: "rule-1",
      pricingRuleVersion: 4,
      options,
    }),
  });

  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });

  assert.equal(result.assessment.status, "QUOTED");
  assert.equal(result.assessment.optionCount, 2);
  assert.equal(result.options.length, 2);
  assert.equal(result.quote.id, "quote-5");
  assert.deepEqual(created.map(quote => quote.version), [5, 6]);
  assert.equal(created[0].assessmentGroupId, created[1].assessmentGroupId);
  assert.ok(created[0].assessmentGroupId);
  assert.equal(result.options[0].routeMode, "END_TO_END");
  assert.equal(result.options[1].totalCustomerChargeMinor, "1500");
  assert.equal(result.options[0].partnerDisplayName, "Carrier A");
  assert.equal(result.options[1].partnerDisplayName, "Carrier B");
  assert.equal("partnerName" in result.options[0], false);
  assert.equal("inputSnapshot" in result.options[0], false);
  assert.deepEqual(quoteUpdates[0].where, { parcelBookingId: booking.id, status: "OFFERED" });
  assert.equal(bookingUpdates.length, 2);
});


test("supersedes prior offers when a fresh partner assessment has no eligible rates", async () => {
  const now = new Date("2026-11-26T13:00:00.000Z");
  const booking = {
    id: "booking-no-rates", senderId: "sender-1", status: "DRAFT", currency: "NGN",
    pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4, pickupLongitude: 4.2,
    destinationLatitude: 7.5, destinationLongitude: 4.3,
    parcelPackages: [{ id: "pkg-1", packageSequence: 1, packageCategory: "DOCUMENT", weightGrams: 100 }],
  };
  const quoteUpdates = [];
  const bookingUpdates = [];
  const tx = {
    parcelBooking: {
      findUnique: async () => booking,
      updateMany: async args => { bookingUpdates.push(args); return { count: 1 }; },
    },
    shipmentQuote: {
      updateMany: async args => { quoteUpdates.push(args); return { count: 1 }; },
    },
  };
  const service = createCustomerShipmentQuotesService({
    prismaClient: { $transaction: async work => work(tx) },
    clock: () => now,
    resolveZones: async () => ({ pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b" }),
    resolveRoute: async () => ({
      routeMode: "END_TO_END",
      origin: { serviceZoneId: "zone-a" }, destination: { serviceZoneId: "zone-b" },
      originHub: null, destinationHub: null, legs: [],
    }),
    assessPartnerRates: async () => ({ status: "UNAVAILABLE", reason: "NO_ACTIVE_PARTNER_RATE" }),
  });

  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });

  assert.equal(result.assessment.status, "UNAVAILABLE");
  assert.equal(result.quote, null);
  assert.deepEqual(quoteUpdates, [{
    where: { parcelBookingId: booking.id, status: "OFFERED" },
    data: { status: "SUPERSEDED" },
  }]);
  assert.equal(bookingUpdates.length, 2);
  assert.equal(bookingUpdates[1].data.pricingSnapshot.latestQuoteAssessment.status, "UNAVAILABLE");
});

test("persists an unavailable assessment when a quoted assessment returns no candidates", async () => {
  const now = new Date("2026-11-26T13:05:00.000Z");
  const booking = {
    id: "booking-empty-options", senderId: "sender-1", status: "DRAFT", currency: "NGN",
    pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4, pickupLongitude: 4.2,
    destinationLatitude: 7.5, destinationLongitude: 4.3,
    parcelPackages: [{ id: "pkg-1", packageSequence: 1, packageCategory: "DOCUMENT", weightGrams: 100 }],
  };
  const quoteUpdates = [];
  const bookingUpdates = [];
  const tx = {
    parcelBooking: {
      findUnique: async () => booking,
      updateMany: async args => { bookingUpdates.push(args); return { count: 1 }; },
    },
    shipmentQuote: { updateMany: async args => { quoteUpdates.push(args); return { count: 1 }; } },
  };
  const service = createCustomerShipmentQuotesService({
    prismaClient: { $transaction: async work => work(tx) },
    clock: () => now,
    resolveZones: async () => ({ pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b" }),
    resolveRoute: async () => ({
      routeMode: "END_TO_END",
      origin: { serviceZoneId: "zone-a" }, destination: { serviceZoneId: "zone-b" },
      originHub: null, destinationHub: null, legs: [],
    }),
    assessPartnerRates: async () => ({ status: "QUOTED", options: [] }),
  });

  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });

  assert.equal(result.assessment.status, "UNAVAILABLE");
  assert.equal(result.assessment.reason, "NO_ELIGIBLE_OPTIONS");
  assert.deepEqual(result.options, []);
  assert.equal(result.quote, null);
  assert.equal(result.assessmentGroupId.length > 0, true);
  assert.equal(quoteUpdates.length, 1);
  assert.equal(bookingUpdates[1].data.pricingSnapshot.latestQuoteAssessment.reason, "NO_ELIGIBLE_OPTIONS");
});


test("accepts and revalidates the selected non-first partner option", async () => {
  const now = new Date("2026-11-26T13:10:00.000Z");
  const booking = {
    id: "booking-select-second", senderId: "sender-1", status: "DRAFT", currency: "NGN",
    publicReference: "LH-SECOND", paymentStatus: "PENDING",
    pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4, pickupLongitude: 4.2,
    destinationLatitude: 7.5, destinationLongitude: 4.3,
    pricingSnapshot: null,
    parcelPackages: [{
      id: "pkg-1", packageSequence: 1, externalPackageRef: "box-1",
      packageCategory: "DOCUMENT", weightGrams: 500,
      lengthMm: null, widthMm: null, heightMm: null,
    }],
  };
  const route = {
    routeMode: "END_TO_END",
    origin: { serviceZoneId: "zone-a", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", latitude: 7.5, longitude: 4.3 },
    originHub: null, destinationHub: null,
    legs: [{
      sequence: 1, type: "INTERSTATE_TRANSPORT",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: null,
      originLatitude: 7.4, originLongitude: 4.2,
      destinationLatitude: 7.5, destinationLongitude: 4.3,
    }],
  };
  const candidates = [
    {
      rateCardId: "card-a", agreementId: "agreement-a", partnerId: "partner-a",
      partnerRateId: "rate-a", rateCardVersion: 2,
      transportChargeMinor: 1000n, platformChargeMinor: 200n, totalCustomerChargeMinor: 1200n,
      packageRateSnapshot: [{ packageSequence: 1, rateId: "rate-a", rateVersion: 1 }],
    },
    {
      rateCardId: "card-b", agreementId: "agreement-b", partnerId: "partner-b",
      partnerRateId: "rate-b", rateCardVersion: 3,
      transportChargeMinor: 1500n, platformChargeMinor: 200n, totalCustomerChargeMinor: 1700n,
      packageRateSnapshot: [{ packageSequence: 1, rateId: "rate-b", rateVersion: 3 }],
    },
  ];
  const selected = candidates[1];
  const routeSnapshot = {
    routeMode: route.routeMode, origin: route.origin, destination: route.destination,
    originHub: null, destinationHub: null,
    legs: route.legs.map(leg => ({
      sequence: leg.sequence, type: leg.type,
      originServiceZoneId: leg.originServiceZoneId,
      destinationServiceZoneId: leg.destinationServiceZoneId,
      originHubPointId: null, destinationHubPointId: null,
      origin: { latitude: 7.4, longitude: 4.2 },
      destination: { latitude: 7.5, longitude: 4.3 },
    })),
    routePlanVersion: 1,
  };
  const quote = {
    id: "quote-second", parcelBookingId: booking.id, version: 6, assessmentGroupId: "group-1",
    status: "OFFERED", currency: "NGN",
    transportChargeMinor: selected.transportChargeMinor,
    collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: selected.platformChargeMinor,
    otherChargesMinor: 0n, totalCustomerChargeMinor: selected.totalCustomerChargeMinor,
    chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 60_000), offeredAt: now,
    acceptedAt: null, partnerAgreementId: selected.agreementId, partnerRateId: selected.partnerRateId,
    inputSnapshot: {
      source: "PARTNER_RATE_CARD", routeSnapshot,
      partnerId: selected.partnerId, partnerRateCardId: selected.rateCardId,
      partnerRateCardVersion: selected.rateCardVersion,
      partnerRateSnapshots: selected.packageRateSnapshot,
      pricingRuleId: "rule-1", pricingRuleVersion: 4,
    },
    parcelBooking: booking,
  };
  const quoteUpdates = [];
  const bookingUpdates = [];
  const tx = {
    shipmentQuote: {
      findFirst: async () => quote,
      updateMany: async args => { quoteUpdates.push(args); return { count: 1 }; },
    },
    parcelBooking: { updateMany: async args => { bookingUpdates.push(args); return { count: 1 }; } },
    bookingEvent: { create: async () => ({}) },
  };
  const service = createCustomerShipmentQuotesService({
    prismaClient: { $transaction: async work => work(tx) },
    clock: () => now,
    resolveZones: async () => ({ pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b" }),
    resolveRoute: async () => route,
    assessPartnerRates: async () => ({
      status: "QUOTED", pricingRuleId: "rule-1", pricingRuleVersion: 4, options: candidates,
    }),
    createPlan: async () => ({ routeMode: "END_TO_END", originHub: null, destinationHub: null, legs: [{
      id: "leg-1", sequence: 1, type: "INTERSTATE_TRANSPORT", status: "READY_FOR_ASSIGNMENT",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    }] }),
  });

  const result = await service.acceptQuote({ bookingId: booking.id, quoteId: quote.id, userId: booking.senderId });

  assert.equal(result.quote.id, "quote-second");
  assert.equal(result.quote.status, "ACCEPTED");
  assert.equal(result.booking.customerPayableMinor, "1700");
  assert.equal(quoteUpdates.length, 2);
  assert.deepEqual(quoteUpdates[0].where, { id: quote.id, status: "OFFERED", expiresAt: { gt: now } });
  assert.deepEqual(quoteUpdates[1].where, {
    parcelBookingId: booking.id, assessmentGroupId: "group-1", id: { not: quote.id }, status: "OFFERED",
  });
  assert.equal(quoteUpdates[1].data.status, "SUPERSEDED");
  assert.equal(bookingUpdates.length, 1);
});
