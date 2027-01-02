import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";

const now = new Date("2026-11-10T12:00:00.000Z");
const booking = overrides => ({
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
    externalPackageRef: null,
    packageCategory: "DOCUMENT",
    weightGrams: 250,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
  }],
  ...overrides,
});

function createHarness({ bookingRecord = booking(), availability = true, parcelServiceability = true, rates = [], initialQuote = null, serviceOptions = {} } = {}) {
  const canonicalState = {
    id: "state-1", countryId: "country-1", code: "NG-XX", name: "Test State", isActive: true,
    country: { code: "NG" },
    lgas: [
      { id: "lga-1", stateId: "state-1", code: "LGA-1", name: "Test LGA 1" },
      { id: "lga-2", stateId: "state-1", code: "LGA-2", name: "Test LGA 2" },
    ],
  };
  const calls = { quoteCreate: [], quoteUpdate: [], bookingUpdate: [], legCreate: [], bookingEvents: [], pricingAvailabilityWhere: null, pricingRateWhere: null, boundarySnapshotReads: 0 };
  let storedQuote = initialQuote;
  let corridorPolicyVersion = 5;
  const tx = {
    parcelBooking: {
      findUnique: async () => bookingRecord,
      updateMany: async args => { calls.bookingUpdate.push(args); if (args.data?.pricingSnapshot) bookingRecord.pricingSnapshot = args.data.pricingSnapshot; return { count: 1 }; },
    },
    serviceZone: {
      findMany: async ({ where } = {}) => {
        if (!parcelServiceability) return [];
        return [
          { id: "zone-a", code: "A", name: "Zone A", stateId: "state-1", state: { id: "state-1" }, lga: null,
            lgaAssociations: [{ stateId: "state-1", lgaId: "lga-1", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
            boundaryGeoJson: { type: "Polygon", coordinates: [[[4.1, 7.3], [4.25, 7.3], [4.25, 7.45], [4.1, 7.45], [4.1, 7.3]]] } },
          { id: "zone-b", code: "B", name: "Zone B", stateId: "state-1", state: { id: "state-1" }, lga: null,
            lgaAssociations: [{ stateId: "state-1", lgaId: "lga-2", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
            boundaryGeoJson: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.4, 7.45], [4.4, 7.6], [4.25, 7.6], [4.25, 7.45]]] } },
        ].filter(zone => !where?.id?.in || where.id.in.includes(zone.id));
      },
    },
    state: {
      findMany: async () => [canonicalState],
      findUnique: async ({ where }) => where.id === "state-1" ? { id: "state-1", isActive: true, country: { isActive: true } } : null,
    },
    lGA: { findFirst: async ({ where }) => canonicalState.lgas.find(item => item.id === where.id && item.stateId === where.stateId) ?? null },
    serviceZoneLga: { findMany: async ({ where }) => [{ serviceZoneId: where.lgaId === "lga-1" ? "zone-a" : "zone-b", lgaId: where.lgaId, stateId: where.stateId }] },
    geographicEndpoint: { findUnique: async ({ where }) => ({
      id: where.canonicalKey === "LGA:lga-1" ? "endpoint-lga-1" : where.canonicalKey === "LGA:lga-2" ? "endpoint-lga-2" : "endpoint-state-1",
      scope: "LGA", stateId: "state-1", lgaId: where.canonicalKey === "LGA:lga-1" ? "lga-1" : "lga-2", canonicalKey: where.canonicalKey,
    }) },
    geographicCorridor: { findUnique: async ({ where }) => {
      const key = where.originEndpointId_destinationEndpointId_serviceType;
      return key.originEndpointId === "endpoint-lga-1" && key.destinationEndpointId === "endpoint-lga-2"
        ? { id: "corridor-lga-1-to-lga-2", serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null, allowsLgaFallback: false, policyVersion: corridorPolicyVersion,
          originEndpoint: { id: "endpoint-lga-1", scope: "LGA", stateId: "state-1", lgaId: "lga-1" },
          destinationEndpoint: { id: "endpoint-lga-2", scope: "LGA", stateId: "state-1", lgaId: "lga-2" } }
        : null;
    } },
    administrativeBoundaryDataset: { findFirst: async () => {
      calls.boundarySnapshotReads += 1;
      return ({
      id: "verified-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion: "2026.06", verificationStatus: "VERIFIED",
      verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: [canonicalState] }),
    });
    } },
    administrativeBoundaryFeature: { findMany: async ({ where }) => [
      { id: "state-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-1",
        geometry: { type: "Polygon", coordinates: [[[4, 7], [5, 7], [5, 8], [4, 8], [4, 7]]] } },
      { id: "lga-feature", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-1", parentSourceCode: "STATE-1",
        geometry: { type: "Polygon", coordinates: [[[4, 7], [4.25, 7], [4.25, 8], [4, 8], [4, 7]]] } },
      { id: "lga-feature-2", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-2", parentSourceCode: "STATE-1",
        geometry: { type: "Polygon", coordinates: [[[4.25, 7], [5, 7], [5, 8], [4.25, 8], [4.25, 7]]] } },
    ] },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => [
      { id: "state-map", datasetId: where.datasetId, featureId: "state-feature", stateId: "state-1",
        reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => [
      { id: "lga-map", datasetId: where.datasetId, featureId: "lga-feature", stateId: "state-1", lgaId: "lga-1",
        reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      { id: "lga-map-2", datasetId: where.datasetId, featureId: "lga-feature-2", stateId: "state-1", lgaId: "lga-2",
        reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    platformRouteAvailability: {
      findFirst: async args => { calls.pricingAvailabilityWhere = args.where; return availability ? { id: "availability-1" } : null; },
    },
    platformRouteRate: { findMany: async args => { calls.pricingRateWhere = args.where; return rates; } },
    deliveryLeg: { create: async ({ data }) => { calls.legCreate.push(data); return { id: `leg-${calls.legCreate.length}`, ...data }; } },
    bookingEvent: { create: async ({ data }) => { calls.bookingEvents.push(data); return { id: `event-${calls.bookingEvents.length}`, ...data }; } },
    shipmentQuote: {
      findFirst: async () => storedQuote,
      updateMany: async args => {
        calls.quoteUpdate.push(args);
        if (storedQuote && args.data?.status) Object.assign(storedQuote, args.data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        calls.quoteCreate.push(data);
        storedQuote = {
          id: "quote-1", parcelBookingId: data.parcelBookingId, version: data.version,
          status: data.status, currency: data.currency, ...data,
          offeredAt: now, acceptedAt: null, parcelBooking: bookingRecord,
        };
        return storedQuote;
      },
    },
  };
  const prismaClient = {
    parcelBooking: { findUnique: async () => bookingRecord },
    shipmentQuote: { findMany: async () => storedQuote ? [storedQuote] : [] },
    $transaction: async work => work(tx),
  };
  return { service: createCustomerShipmentQuotesService({ prismaClient, clock: () => now, ...serviceOptions }), calls, setCorridorPolicyVersion: value => { corridorPolicyVersion = value; } };
}

const platformRate = {
  id: "rate-1",
  parcelCategory: "DOCUMENT",
  minWeightGrams: 1,
  maxWeightGrams: 1000,
  maxLengthMm: null,
  maxWidthMm: null,
  maxHeightMm: null,
  customerTransportChargeMinor: 1000n,
  platformChargeMinor: 200n,
  driverPayoutMinor: 700n,
  estimatedTransitMinutes: 90,
  version: 3,
};

test("creates a customer-visible platform route quote while keeping driver payout internal", async () => {
  const { service, calls } = createHarness({ rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "QUOTED");
  assert.equal(result.assessment.routeMode, "LOCAL_DIRECT");
  assert.equal(result.quote.totalCustomerChargeMinor, "1200");
  assert.equal(result.quote.platformChargeMinor, "200");
  assert.equal("driverPayoutMinor" in result.quote, false);
  assert.equal("inputSnapshot" in result.quote, false);
  assert.equal(calls.quoteCreate.length, 1);
  assert.equal(calls.quoteCreate[0].inputSnapshot.driverPayoutMinor, "700");
  assert.equal(calls.quoteCreate[0].inputSnapshot.packageRateSnapshot[0].rateVersion, 3);
  assert.equal(calls.bookingUpdate.length, 2);
});


test("customer quote revalidates persisted canonical endpoint identities without boundary inference", async () => {
  const record = booking({
    pickupStateId: "state-1",
    pickupLgaId: "lga-1",
    destinationStateId: "state-1",
    destinationLgaId: "lga-2",
  });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "QUOTED");
  assert.equal(calls.boundarySnapshotReads, 0);
  assert.equal(calls.quoteCreate.length, 1);
  assert.equal(calls.quoteCreate[0].inputSnapshot.routeSnapshot.geographicResolution.status, "RESOLVED");
});

test("accepts a LOCAL_DIRECT platform quote and pins customer charges and internal driver payout", async () => {
  const { service, calls } = createHarness({ rates: [platformRate] });
  const offered = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(offered.assessment.status, "QUOTED");
  assert.equal(offered.quote.totalCustomerChargeMinor, "1200");
  assert.equal("driverPayoutMinor" in offered.quote, false);

  const accepted = await service.acceptQuote({
    bookingId: "booking-1",
    quoteId: offered.quote.id,
    userId: "sender-1",
  });

  assert.equal(accepted.quote.status, "ACCEPTED");
  assert.equal("driverPayoutMinor" in accepted.quote, false);
  assert.equal(accepted.booking.status, "AWAITING_PARTNER_ASSIGNMENT");
  assert.equal(accepted.booking.customerPayableMinor, "1200");
  assert.equal("pricingSnapshot" in accepted.booking, false);
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.source, "PLATFORM_ROUTE_RATE");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.driverPayoutMinor, "700");
  assert.equal(accepted.deliveryPlan.routeMode, "LOCAL_DIRECT");
  assert.equal(accepted.deliveryPlan.legs.length, 1);
  assert.equal(accepted.deliveryPlan.legs[0].type, "LOCAL_PICKUP");
  assert.equal("metadata" in accepted.deliveryPlan.legs[0], false);
  assert.equal(calls.legCreate[0].metadata.driverPayoutMinor, "700");
  assert.equal(calls.legCreate.length, 1);
  assert.equal(calls.bookingEvents.at(-1).eventType, "CUSTOMER_SHIPMENT_QUOTE_ACCEPTED");
});

test("uses the requested validated quote expiry window", async () => {
  const { service, calls } = createHarness({ rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1", expiresInMinutes: 30 });

  assert.equal(result.quote.expiresAt.toISOString(), "2026-11-10T12:30:00.000Z");
  assert.equal(calls.quoteCreate[0].expiresAt.toISOString(), "2026-11-10T12:30:00.000Z");
});

test("an expired customer quote cannot be accepted and is marked expired", async () => {
  const expiredQuote = {
    id: "expired-quote",
    parcelBookingId: "booking-1",
    status: "OFFERED",
    expiresAt: new Date(now.getTime() - 1),
    parcelBooking: booking(),
  };
  const { service, calls } = createHarness({ initialQuote: expiredQuote });

  const result = await service.acceptQuote({
    bookingId: "booking-1",
    quoteId: expiredQuote.id,
    userId: "sender-1",
  });

  assert.deepEqual(result, {
    conflict: {
      code: "QUOTE_NOT_ACTIVE",
      message: "This quote is no longer active. Request a fresh quote.",
    },
  });
  assert.equal(expiredQuote.status, "EXPIRED");
  assert.equal(calls.quoteUpdate.at(-1).data.status, "EXPIRED");
});

test("does not estimate missing package weight or create a quote", async () => {
  const record = booking({ parcelPackages: [{ ...booking().parcelPackages[0], weightGrams: null }] });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "REQUIRES_MEASUREMENT");
  assert.equal(result.quote, null);
  assert.equal(calls.quoteCreate.length, 0);
});

test("fails closed when the directed corridor has no active approval", async () => {
  const { service, calls } = createHarness({ availability: false, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(result.quote, null);
  assert.equal(calls.quoteCreate.length, 0);
});

test("does not disclose or quote another sender's booking", async () => {
  const { service, calls } = createHarness({ bookingRecord: booking({ senderId: "different-sender" }), rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.forbidden, true);
  assert.equal(calls.quoteCreate.length, 0);
});

test("requires a draft booking and package facts before quote assessment", async () => {
  const { service, calls } = createHarness({ bookingRecord: booking({ status: "MATCHING" }) });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.conflict.code, "BOOKING_NOT_QUOTABLE");
  assert.equal(calls.quoteCreate.length, 0);
});


test("customer quote refuses endpoints after parcel serviceability is withdrawn", async () => {
  const { service, calls } = createHarness({ parcelServiceability: false, rates: [platformRate] });
  await assert.rejects(
    service.createQuote({ bookingId: "booking-1", userId: "sender-1" }),
    error => error.code === "SERVICE_ZONE_NOT_SERVICEABLE",
  );
  assert.equal(calls.quoteCreate.length, 0);
});

test("customer quote refuses coordinates that no longer resolve to the booking's stored zones", async () => {
  const record = booking({ pickupServiceZoneId: "zone-b" });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  await assert.rejects(
    service.createQuote({ bookingId: "booking-1", userId: "sender-1" }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
  assert.equal(calls.quoteCreate.length, 0);
});

test("persists an unsuccessful quote assessment for customer recovery after reload", async () => {
  const record = booking({ parcelPackages: [{ ...booking().parcelPackages[0], weightGrams: null }] });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });
  const listed = await service.listQuotes({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "REQUIRES_MEASUREMENT");
  assert.equal(listed.items.length, 0);
  assert.equal(listed.latestAssessment.status, "REQUIRES_MEASUREMENT");
  assert.equal(listed.latestAssessment.assessedAt, result.assessment.assessedAt);
  assert.equal(calls.bookingUpdate.length, 2);
});

test("returns quote items and only customer-safe latest assessment metadata", async () => {
  const { service } = createHarness({ rates: [platformRate] });
  await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });
  const listed = await service.listQuotes({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].id, "quote-1");
  assert.equal(listed.latestAssessment.status, "QUOTED");
  assert.equal(listed.latestAssessment.source, "PLATFORM_ROUTE_RATE");
  assert.equal(listed.latestAssessment.routeMode, "LOCAL_DIRECT");
  assert.equal(listed.latestAssessment.packageCount, 1);
  assert.equal("executionReadiness" in listed.latestAssessment, false);
});

test("customer quote rejection matches the API contract and safely replays", async () => {
  const { service } = createHarness({ rates: [platformRate] });
  const created = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  const first = await service.rejectQuote({ bookingId: "booking-1", quoteId: created.quote.id, userId: "sender-1" });
  const replay = await service.rejectQuote({ bookingId: "booking-1", quoteId: created.quote.id, userId: "sender-1" });

  assert.deepEqual(first, { rejected: true, replay: false });
  assert.deepEqual(replay, { rejected: true, replay: true });
});


test("ADMIN and SUPPORT can read customer-safe quote records without gaining customer acceptance rights", async () => {
  const { service } = createHarness();
  const admin = await service.listQuotes({ bookingId: "booking-1", userId: "admin-1", role: "ADMIN" });
  const support = await service.listQuotes({ bookingId: "booking-1", userId: "support-1", role: "SUPPORT" });
  const customer = await service.listQuotes({ bookingId: "booking-1", userId: "sender-1", role: "CUSTOMER" });
  const stranger = await service.listQuotes({ bookingId: "booking-1", userId: "stranger-1", role: "CUSTOMER" });

  assert.deepEqual(admin.items, []);
  assert.deepEqual(support.items, []);
  assert.deepEqual(customer.items, []);
  assert.equal(stranger.forbidden, true);
});

test("accepts an Admin-issued operational trip quote through the unified customer quote service", async () => {
  const bookingRecord = booking();
  const route = {
    routeMode: "LOCAL_DIRECT",
    origin: { serviceZoneId: "zone-a", code: "A", name: "Zone A", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", code: "B", name: "Zone B", latitude: 7.5, longitude: 4.3 },
    originHub: null,
    destinationHub: null,
    legs: [],
  };
  const routeSnapshot = {
    routeMode: route.routeMode, origin: route.origin, destination: route.destination,
    originHub: null, destinationHub: null, routePlanVersion: 1,
    legs: [{
      sequence: 1, type: "LOCAL_PICKUP",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: null,
      origin: { latitude: 7.4, longitude: 4.2 },
      destination: { latitude: 7.5, longitude: 4.3 },
    }],
  };
  const operationalLegs = [{
    sequence: 1, type: "LOCAL_PICKUP", executionType: "PLATFORM_MANAGED_DRIVER",
    customerChargeMinor: "1000", driverPayoutMinor: "700",
    payeeName: "Contract driver", payeePhone: "+2348012345678",
    originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    originHubPointId: null, destinationHubPointId: null,
    origin: { latitude: 7.4, longitude: 4.2 },
    destination: { latitude: 7.5, longitude: 4.3 },
  }];
  const quote = {
    id: "quote-admin-trip", parcelBookingId: bookingRecord.id, version: 1,
    status: "OFFERED", currency: "NGN",
    transportChargeMinor: 1000n, collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: 1200n, chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 60_000),
    offeredAt: now, acceptedAt: null,
    inputSnapshot: {
      source: "ADMIN_OPERATIONAL_TRIP", routeSnapshot,
      packageSnapshot: [{ id: "package-1", packageCategory: "DOCUMENT", weightGrams: 250, lengthMm: null, widthMm: null, heightMm: null }],
      operationalLegs, reason: "Approved one-off operational price", issuedByUserId: "admin-1",
    },
    parcelBooking: bookingRecord,
  };
  let validationCalls = 0;
  let planArgs = null;
  const { service, calls } = createHarness({
    bookingRecord,
    initialQuote: quote,
    serviceOptions: {
      resolveZones: async () => ({}),
      resolveRoute: async () => route,
      validateOperationalTrip: async () => { validationCalls += 1; return true; },
      createPlan: async args => {
        planArgs = args;
        return { routeMode: "LOCAL_DIRECT", originHub: null, destinationHub: null,
          legs: [{ id: "leg-1", sequence: 1, type: "LOCAL_PICKUP", status: "ASSIGNED" }] };
      },
    },
  });

  const accepted = await service.acceptQuote({ bookingId: bookingRecord.id, quoteId: quote.id, userId: "sender-1" });

  assert.equal(validationCalls, 1);
  assert.equal(accepted.quote.status, "ACCEPTED");
  assert.equal("driverPayoutMinor" in accepted.quote, false);
  assert.equal(accepted.booking.status, "AWAITING_PAYMENT");
  assert.equal(accepted.booking.customerPayableMinor, "1200");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.source, "ADMIN_OPERATIONAL_TRIP");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.internalExecutionCostMinor, "700");
  assert.equal(calls.bookingEvents.at(-1).toStatus, "AWAITING_PAYMENT");
  assert.equal(planArgs.actorUserId, "sender-1");
  assert.equal(planArgs.quote.inputSnapshot.issuedByUserId, "admin-1");
});

test("refuses an Admin operational trip quote when its execution snapshot is stale", async () => {
  const bookingRecord = booking();
  const route = {
    routeMode: "LOCAL_DIRECT",
    origin: { serviceZoneId: "zone-a", code: "A", name: "Zone A", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", code: "B", name: "Zone B", latitude: 7.5, longitude: 4.3 },
    originHub: null, destinationHub: null,
    legs: [],
  };
  const routeSnapshot = {
    routeMode: route.routeMode, origin: route.origin, destination: route.destination,
    originHub: null, destinationHub: null, routePlanVersion: 1,
    legs: [{
      sequence: 1, type: "LOCAL_PICKUP", originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: null,
      origin: { latitude: 7.4, longitude: 4.2 }, destination: { latitude: 7.5, longitude: 4.3 },
    }],
  };
  const quote = {
    id: "quote-stale-trip", parcelBookingId: bookingRecord.id, version: 1, status: "OFFERED", currency: "NGN",
    transportChargeMinor: 1000n, collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: 1200n, chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 60_000),
    offeredAt: now, acceptedAt: null,
    inputSnapshot: {
      source: "ADMIN_OPERATIONAL_TRIP", routeSnapshot,
      packageSnapshot: [{ id: "package-1", packageCategory: "DOCUMENT", weightGrams: 250, lengthMm: null, widthMm: null, heightMm: null }],
      operationalLegs: [{ sequence: 1, type: "LOCAL_PICKUP", executionType: "PLATFORM_MANAGED_DRIVER", customerChargeMinor: "1000", driverPayoutMinor: "700", payeeName: "Contract driver" }],
      reason: "Approved one-off operational price", issuedByUserId: "admin-1",
    },
    parcelBooking: bookingRecord,
  };
  let planCalled = false;
  const { service, calls } = createHarness({
    bookingRecord,
    initialQuote: quote,
    serviceOptions: {
      resolveZones: async () => ({}),
      resolveRoute: async () => route,
      validateOperationalTrip: async () => false,
      createPlan: async () => { planCalled = true; return { legs: [] }; },
    },
  });

  const result = await service.acceptQuote({ bookingId: bookingRecord.id, quoteId: quote.id, userId: "sender-1" });

  assert.equal(result.conflict.code, "OPERATIONAL_TRIP_CHANGED");
  assert.equal(planCalled, false);
  assert.equal(calls.bookingUpdate.length, 0);
  assert.equal(quote.status, "OFFERED");
});

 
test("fails closed for legacy Admin operational quotes without an original author", async () => {
  const bookingRecord = booking();
  const route = {
    routeMode: "LOCAL_DIRECT",
    origin: { serviceZoneId: "zone-a", code: "A", name: "Zone A", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", code: "B", name: "Zone B", latitude: 7.5, longitude: 4.3 },
    originHub: null, destinationHub: null, legs: [],
  };
  const routeSnapshot = {
    routeMode: "LOCAL_DIRECT", origin: route.origin, destination: route.destination,
    originHub: null, destinationHub: null, routePlanVersion: 1,
    legs: [{
      sequence: 1, type: "LOCAL_PICKUP", originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: null,
      origin: { latitude: 7.4, longitude: 4.2 }, destination: { latitude: 7.5, longitude: 4.3 },
    }],
  };
  const quote = {
    id: "legacy-admin-trip", parcelBookingId: bookingRecord.id, version: 1, status: "OFFERED", currency: "NGN",
    transportChargeMinor: 1000n, collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: 1200n, chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 60_000),
    offeredAt: now, acceptedAt: null,
    inputSnapshot: {
      source: "ADMIN_OPERATIONAL_TRIP", routeSnapshot,
      operationalLegs: [{ sequence: 1, type: "LOCAL_PICKUP", executionType: "PLATFORM_MANAGED_DRIVER", customerChargeMinor: "1000", driverPayoutMinor: "700", payeeName: "Contract driver" }],
      reason: "Legacy quote without issuer attribution",
    },
    parcelBooking: bookingRecord,
  };
  let planCalled = false;
  const { service, calls } = createHarness({
    bookingRecord,
    initialQuote: quote,
    serviceOptions: {
      resolveZones: async () => ({}),
      resolveRoute: async () => route,
      validateOperationalTrip: async () => true,
      createPlan: async () => { planCalled = true; return { legs: [] }; },
    },
  });

  const result = await service.acceptQuote({ bookingId: bookingRecord.id, quoteId: quote.id, userId: "sender-1" });

  assert.equal(result.conflict.code, "OPERATIONAL_QUOTE_PROVENANCE_MISSING");
  assert.equal(planCalled, false);
  assert.equal(calls.bookingUpdate.length, 0);
  assert.equal(quote.status, "OFFERED");
});

 
test("accepts an Admin operational trip quote for a HUB_ASSISTED multi-leg route", async () => {
  const bookingRecord = booking();
  const route = {
    routeMode: "HUB_ASSISTED",
    origin: { serviceZoneId: "zone-a", code: "A", name: "Zone A", latitude: 7.4, longitude: 4.2 },
    destination: { serviceZoneId: "zone-b", code: "B", name: "Zone B", latitude: 7.5, longitude: 4.3 },
    originHub: { id: "hub-a", name: "Origin hub" },
    destinationHub: { id: "hub-b", name: "Destination hub" },
    legs: [
      { sequence: 1, type: "LOCAL_PICKUP", originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-a", originHubPointId: null, destinationHubPointId: "hub-a", originLatitude: 7.4, originLongitude: 4.2, destinationLatitude: 7.41, destinationLongitude: 4.21 },
      { sequence: 2, type: "INTERSTATE_TRANSPORT", originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b", originHubPointId: "hub-a", destinationHubPointId: "hub-b", originLatitude: 7.41, originLongitude: 4.21, destinationLatitude: 7.49, destinationLongitude: 4.29 },
      { sequence: 3, type: "FINAL_MILE", originServiceZoneId: "zone-b", destinationServiceZoneId: "zone-b", originHubPointId: "hub-b", destinationHubPointId: null, originLatitude: 7.49, originLongitude: 4.29, destinationLatitude: 7.5, destinationLongitude: 4.3 },
    ],
  };
  const routeSnapshot = {
    routeMode: route.routeMode, origin: route.origin, destination: route.destination,
    originHub: route.originHub, destinationHub: route.destinationHub, routePlanVersion: 1,
    legs: route.legs.map(leg => ({
      sequence: leg.sequence, type: leg.type,
      originServiceZoneId: leg.originServiceZoneId, destinationServiceZoneId: leg.destinationServiceZoneId,
      originHubPointId: leg.originHubPointId, destinationHubPointId: leg.destinationHubPointId,
      origin: { latitude: leg.originLatitude, longitude: leg.originLongitude },
      destination: { latitude: leg.destinationLatitude, longitude: leg.destinationLongitude },
    })),
  };
  const operationalLegs = [
    { sequence: 1, type: "LOCAL_PICKUP", executionType: "PLATFORM_MANAGED_DRIVER", customerChargeMinor: "300", driverPayoutMinor: "200", payeeName: "Pickup driver" },
    { sequence: 2, type: "INTERSTATE_TRANSPORT", executionType: "PARTNER", customerChargeMinor: "500", executionCostMinor: "400", partnerId: "partner-1", agreementId: "agreement-1" },
    { sequence: 3, type: "FINAL_MILE", executionType: "PLATFORM_MANAGED_DRIVER", customerChargeMinor: "200", driverPayoutMinor: "100", payeeName: "Final-mile driver" },
  ];
  const quote = {
    id: "quote-admin-hub-trip", parcelBookingId: bookingRecord.id, version: 1, status: "OFFERED", currency: "NGN",
    transportChargeMinor: 1000n, collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: 1200n, chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 60_000),
    offeredAt: now, acceptedAt: null,
    inputSnapshot: {
      source: "ADMIN_OPERATIONAL_TRIP", routeSnapshot, operationalLegs,
      reason: "Approved hub-assisted operational plan", issuedByUserId: "admin-1",
    },
    parcelBooking: bookingRecord,
  };
  let validationCalls = 0;
  let planArgs = null;
  const { service } = createHarness({
    bookingRecord,
    initialQuote: quote,
    serviceOptions: {
      resolveZones: async () => ({}),
      resolveRoute: async () => route,
      validateOperationalTrip: async () => { validationCalls += 1; return true; },
      createPlan: async args => {
        planArgs = args;
        return { routeMode: "HUB_ASSISTED", originHub: route.originHub, destinationHub: route.destinationHub,
          legs: route.legs.map((leg, index) => ({ id: `leg-${index + 1}`, sequence: leg.sequence, type: leg.type, status: "PLANNED" })) };
      },
    },
  });

  const accepted = await service.acceptQuote({ bookingId: bookingRecord.id, quoteId: quote.id, userId: "sender-1" });

  assert.equal(validationCalls, 1);
  assert.equal(accepted.booking.status, "AWAITING_PAYMENT");
  assert.equal(accepted.deliveryPlan.routeMode, "HUB_ASSISTED");
  assert.equal(accepted.deliveryPlan.legs.length, 3);
  assert.equal(planArgs.quote.inputSnapshot.routeSnapshot.legs.length, 3);
});


test("new customer direct parcel quotes use persisted canonical endpoints and snapshot corridor policy", async () => {
  const record = booking({
    pickupStateId: "state-1",
    pickupLgaId: "lga-1",
    destinationStateId: "state-1",
    destinationLgaId: "lga-2",
  });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "QUOTED");
  assert.equal(result.quote.totalCustomerChargeMinor, "1200");
  assert.equal(calls.pricingAvailabilityWhere.geographicCorridorId, "corridor-lga-1-to-lga-2");
  assert.equal(calls.pricingAvailabilityWhere.originServiceZoneId, undefined);
  assert.equal(calls.pricingRateWhere.geographicCorridorId, "corridor-lga-1-to-lga-2");
  assert.equal(calls.pricingRateWhere.originServiceZoneId, undefined);
  assert.equal(calls.quoteCreate[0].inputSnapshot.source, "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR");
  assert.equal(calls.quoteCreate[0].inputSnapshot.geographicResolution.corridor.policyVersion, 5);
  assert.equal(calls.quoteCreate[0].inputSnapshot.routeSnapshot.geographicResolution.matchMode, "EXACT_LGA");
});

test("partially identified customer booking endpoints cannot fall back to legacy zone tariffs", async () => {
  const record = booking({ pickupStateId: "state-1", pickupLgaId: "lga-1" });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const result = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });

  assert.equal(result.assessment.status, "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE");
  assert.equal(result.quote, null);
  assert.equal(calls.pricingAvailabilityWhere, null);
  assert.equal(calls.pricingRateWhere, null);
});


test("accepts a canonical direct quote only while its corridor policy and tariff snapshot remain current", async () => {
  const record = booking({
    pickupStateId: "state-1",
    pickupLgaId: "lga-1",
    destinationStateId: "state-1",
    destinationLgaId: "lga-2",
  });
  const { service, calls } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const offered = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });
  assert.equal(offered.assessment.status, "QUOTED");

  const accepted = await service.acceptQuote({
    bookingId: "booking-1",
    quoteId: offered.quote.id,
    userId: "sender-1",
  });

  assert.equal(accepted.quote.status, "ACCEPTED");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.source, "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.routeSnapshot.geographicResolution.corridor.policyVersion, 5);
});

test("rejects acceptance when the canonical corridor policy version changes after quote issuance", async () => {
  const record = booking({
    pickupStateId: "state-1",
    pickupLgaId: "lga-1",
    destinationStateId: "state-1",
    destinationLgaId: "lga-2",
  });
  const { service, calls, setCorridorPolicyVersion } = createHarness({ bookingRecord: record, rates: [platformRate] });
  const offered = await service.createQuote({ bookingId: "booking-1", userId: "sender-1" });
  assert.equal(offered.assessment.status, "QUOTED");
  setCorridorPolicyVersion(6);

  const result = await service.acceptQuote({
    bookingId: "booking-1",
    quoteId: offered.quote.id,
    userId: "sender-1",
  });

  assert.equal(result.conflict.code, "PLATFORM_TARIFF_CHANGED");
  assert.equal(calls.bookingUpdate.at(-1).data.pricingSnapshot.quoteId, undefined);
  assert.equal(calls.quoteUpdate.some(item => item.where?.id === offered.quote.id && item.data?.status === "ACCEPTED"), false);
});

test("recipient collection quote acceptance stays blocked until accountless release authorization exists", async () => {
  const bookingRecord = booking({
    recipientHandoffMode: "HUB_COLLECTION",
    recipientHubPointId: "hub-destination",
  });
  const quote = {
    id: "recipient-collection-quote",
    parcelBookingId: bookingRecord.id,
    status: "OFFERED",
    currency: "NGN",
    expiresAt: new Date(now.getTime() + 60_000),
    inputSnapshot: { source: "PLATFORM_OPERATIONAL_TARIFF" },
    parcelBooking: bookingRecord,
  };
  const { service, calls } = createHarness({ bookingRecord, initialQuote: quote });
  const result = await service.acceptQuote({
    bookingId: bookingRecord.id,
    quoteId: quote.id,
    userId: "sender-1",
  });
  assert.deepEqual(result, {
    conflict: {
      code: "RECIPIENT_COLLECTION_RELEASE_NOT_READY",
      message: "Recipient hub collection cannot be accepted until the accountless recipient authorization and release workflow is implemented. No payment or dispatch action has been taken.",
    },
  });
  assert.equal(calls.bookingUpdate.length, 0);
  assert.equal(calls.legCreate.length, 0);
  assert.equal(calls.quoteUpdate.length, 0);
  assert.equal(quote.status, "OFFERED");
});
