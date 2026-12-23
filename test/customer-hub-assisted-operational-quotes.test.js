import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";

const now = new Date("2026-11-13T12:00:00.000Z");
const booking = {
  id: "booking-hub-1",
  publicReference: "LH-HUB-1",
  senderId: "sender-1",
  status: "DRAFT",
  paymentStatus: "INITIALIZED",
  currency: "NGN",
  pickupServiceZoneId: "zone-a",
  destinationServiceZoneId: "zone-b",
  pickupLatitude: 7.4,
  pickupLongitude: 4.2,
  destinationLatitude: 7.5,
  destinationLongitude: 4.3,
  parcelPackages: [{
    id: "package-1", packageSequence: 1, externalPackageRef: null,
    packageCategory: "documents", weightGrams: 1500,
    lengthMm: 100, widthMm: 100, heightMm: 100,
  }],
  pricingSnapshot: null,
};

const hubs = [
  {
    id: "hub-a", name: "Origin Hub", serviceZoneId: "zone-a",
    latitude: 7.41, longitude: 4.21, status: "ACTIVE",
    operatorVerificationStatus: "VERIFIED", acceptedParcelTypes: ["DOCUMENT"],
    capacityConfig: { maxParcels: 10 },
  },
  {
    id: "hub-b", name: "Destination Hub", serviceZoneId: "zone-b",
    latitude: 7.49, longitude: 4.29, status: "ACTIVE",
    operatorVerificationStatus: "VERIFIED", acceptedParcelTypes: ["DOCUMENT"],
    capacityConfig: { maxParcels: 10 },
  },
];

function tariff(scope, legType, locator, id, charge) {
  return {
    id, version: 1, scope, legType, operationType: null, status: "ACTIVE",
    serviceZoneId: locator.serviceZoneId ?? null,
    geographicEndpointId: locator.geographicEndpointId ?? null,
    originHubPointId: locator.originHubPointId ?? null,
    destinationHubPointId: locator.destinationHubPointId ?? null,
    hubPointId: null, parcelCategory: "documents",
    minWeightGrams: 1001, maxWeightGrams: 3000,
    maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
    currency: "NGN", customerChargeMinor: BigInt(charge),
    platformChargeMinor: 100n,
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveUntil: null,
  };
}

function makeHarness({ missingScope = null, canonical = false } = {}) {
  const tariffs = canonical ? [
    tariff("LOCAL_LGA", "LOCAL_PICKUP", { geographicEndpointId: "endpoint-lga-a" }, "pickup-lga", 1000),
    tariff("HUB_PAIR", "INTERSTATE_TRANSPORT", { originHubPointId: "hub-a", destinationHubPointId: "hub-b" }, "linehaul", 2000),
    tariff("LOCAL_LGA", "FINAL_MILE", { geographicEndpointId: "endpoint-lga-b" }, "final-lga", 3000),
  ] : [
    tariff("LOCAL_ZONE", "LOCAL_PICKUP", { serviceZoneId: "zone-a" }, "pickup", 1000),
    tariff("HUB_PAIR", "INTERSTATE_TRANSPORT", { originHubPointId: "hub-a", destinationHubPointId: "hub-b" }, "linehaul", 2000),
    tariff("LOCAL_ZONE", "FINAL_MILE", { serviceZoneId: "zone-b" }, "final", 3000),
  ];
  const bookingRecord = {
    ...booking,
    ...(canonical ? {
      pickupStateId: "state-a", pickupLgaId: "lga-a",
      destinationStateId: "state-b", destinationLgaId: "lga-b",
    } : {}),
    parcelPackages: booking.parcelPackages.map(pkg => ({ ...pkg })),
    pricingSnapshot: null,
  };
  const originEndpoint = { id: "endpoint-lga-a", scope: "LGA", stateId: "state-a", lgaId: "lga-a", canonicalKey: "LGA:lga-a" };
  const destinationEndpoint = { id: "endpoint-lga-b", scope: "LGA", stateId: "state-b", lgaId: "lga-b", canonicalKey: "LGA:lga-b" };
  const corridor = {
    id: "corridor-a-to-b", serviceType: "PARCEL_DELIVERY", isEnabled: true,
    startsAt: null, endsAt: null, allowsLgaFallback: false, policyVersion: 1,
    originEndpoint, destinationEndpoint,
  };
  const hubRecords = hubs.map(hub => ({ ...hub }));
  const calls = { quoteCreate: [], quoteUpdate: [], bookingUpdate: [], deliveryLegCreate: [], bookingEvents: [] };
  let storedQuote = null;
  const tx = {
    parcelBooking: {
      findUnique: async () => bookingRecord,
      updateMany: async args => {
        calls.bookingUpdate.push(args);
        Object.assign(bookingRecord, args.data);
        return { count: 1 };
      },
    },
    serviceZone: {
      findMany: async () => [
        { id: "zone-a", code: "A", name: "Zone A", stateId: "state-a", state: { id: "state-a" }, lga: null,
          lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
          boundaryGeoJson: { type: "Polygon", coordinates: [[[4.0, 7.3], [4.25, 7.3], [4.25, 7.45], [4.0, 7.45], [4.0, 7.3]]] } },
        { id: "zone-b", code: "B", name: "Zone B", stateId: "state-b", state: { id: "state-b" }, lga: null,
          lgaAssociations: [{ stateId: "state-b", lgaId: "lga-b", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
          boundaryGeoJson: { type: "Polygon", coordinates: [[[4.26, 7.46], [4.5, 7.46], [4.5, 7.7], [4.26, 7.7], [4.26, 7.46]]] } },
      ],
    },
    state: {
      findMany: async () => [],
      findUnique: async ({ where }) => ({ id: where.id, isActive: true, country: { isActive: true } }),
    },
    lGA: { findFirst: async ({ where }) => ({ id: where.id, stateId: where.stateId }) },
    serviceZoneLga: { findMany: async ({ where }) => [{
      serviceZoneId: where.lgaId === "lga-a" ? "zone-a" : "zone-b",
      lgaId: where.lgaId, stateId: where.stateId,
    }] },
    geographicEndpoint: {
      findUnique: async ({ where }) => where.canonicalKey === "LGA:lga-a" ? originEndpoint : destinationEndpoint,
    },
    geographicCorridor: { findUnique: async () => corridor },
    administrativeBoundaryDataset: { findFirst: async () => ({
      id: "verified-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion: "2026.06", verificationStatus: "VERIFIED",
      verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    }) },
    administrativeBoundaryFeature: { findMany: async ({ where }) => [
      { id: "state-feature-a", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-A", geometry: { type: "Polygon", coordinates: [[[4.0, 7.3], [4.25, 7.3], [4.25, 7.45], [4.0, 7.45], [4.0, 7.3]]] } },
      { id: "state-feature-b", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-B", geometry: { type: "Polygon", coordinates: [[[4.26, 7.46], [4.5, 7.46], [4.5, 7.7], [4.26, 7.7], [4.26, 7.46]]] } },
      { id: "lga-feature-a", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-A", parentSourceCode: "STATE-A", geometry: { type: "Polygon", coordinates: [[[4.0, 7.3], [4.25, 7.3], [4.25, 7.45], [4.0, 7.45], [4.0, 7.3]]] } },
      { id: "lga-feature-b", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-B", parentSourceCode: "STATE-B", geometry: { type: "Polygon", coordinates: [[[4.26, 7.46], [4.5, 7.46], [4.5, 7.7], [4.26, 7.7], [4.26, 7.46]]] } },
    ] },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => [
      { id: "state-map-a", datasetId: where.datasetId, featureId: "state-feature-a", stateId: "state-a", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      { id: "state-map-b", datasetId: where.datasetId, featureId: "state-feature-b", stateId: "state-b", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => [
      { id: "lga-map-a", datasetId: where.datasetId, featureId: "lga-feature-a", stateId: "state-a", lgaId: "lga-a", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      { id: "lga-map-b", datasetId: where.datasetId, featureId: "lga-feature-b", stateId: "state-b", lgaId: "lga-b", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    hubPoint: { findMany: async () => hubRecords },
    platformOperationalTariffAvailability: {
      findFirst: async ({ where }) => missingScope === where.scope
        ? null : { isEnabled: true, startsAt: null, endsAt: null },
    },
    platformOperationalTariff: {
      findMany: async ({ where }) => tariffs.filter(item =>
        item.scope === where.scope && item.legType === where.legType
        && item.serviceZoneId === where.serviceZoneId
        && item.geographicEndpointId === where.geographicEndpointId
        && item.originHubPointId === where.originHubPointId
        && item.destinationHubPointId === where.destinationHubPointId
        && where.parcelCategory.in.includes(item.parcelCategory)
        && item.currency === where.currency && item.status === "ACTIVE"
        && item.effectiveFrom <= now),
    },
    shipmentQuote: {
      findFirst: async args => args.include?.parcelBooking
        ? (storedQuote ? { ...storedQuote, parcelBooking: bookingRecord } : null)
        : null,
      updateMany: async args => {
        calls.quoteUpdate.push(args);
        if (storedQuote && storedQuote.id === args.where.id && storedQuote.status === args.where.status) {
          Object.assign(storedQuote, args.data);
          return { count: 1 };
        }
        return { count: 0 };
      },
      create: async ({ data }) => {
        calls.quoteCreate.push(data);
        storedQuote = {
          id: "quote-hub-1", parcelBookingId: data.parcelBookingId,
          version: data.version, status: data.status, currency: data.currency,
          ...data, offeredAt: now, acceptedAt: null,
        };
        return storedQuote;
      },
    },
    deliveryLeg: {
      findMany: async () => calls.deliveryLegCreate.map((data, index) => ({
        id: `delivery-leg-${index + 1}`, sequence: data.sequence, type: data.type,
        status: data.status, originServiceZoneId: data.originServiceZoneId,
        destinationServiceZoneId: data.destinationServiceZoneId,
        originHubPointId: data.originHubPointId, destinationHubPointId: data.destinationHubPointId,
      })),
      create: async ({ data }) => {
        calls.deliveryLegCreate.push(data);
        return {
          id: `delivery-leg-${data.sequence}`, sequence: data.sequence,
          type: data.type, status: data.status,
          originServiceZoneId: data.originServiceZoneId,
          destinationServiceZoneId: data.destinationServiceZoneId,
          originHubPointId: data.originHubPointId,
          destinationHubPointId: data.destinationHubPointId,
        };
      },
    },
    bookingEvent: {
      create: async ({ data }) => { calls.bookingEvents.push(data); return data; },
    },
  };
  const prismaClient = { $transaction: async work => work(tx) };
  let clockOffset = 0;
  const clock = () => new Date(now.getTime() + clockOffset);
  return {
    service: createCustomerShipmentQuotesService({ prismaClient, clock }),
    calls, tariffs, hubRecords, bookingRecord, corridor,
    advanceClock: milliseconds => { clockOffset += milliseconds; },
    get storedQuote() { return storedQuote; },
  };
}

test("issues a customer quote from pickup, directed hub-pair and final-mile tariffs", async () => {
  const { service, calls } = makeHarness();
  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });

  assert.equal(result.assessment.status, "QUOTED");
  assert.equal(result.assessment.source, "PLATFORM_OPERATIONAL_TARIFF");
  assert.equal(result.assessment.routeMode, "HUB_ASSISTED");
  assert.equal(result.quote.transportChargeMinor, "6000");
  assert.equal(result.quote.platformChargeMinor, "300");
  assert.equal(result.quote.totalCustomerChargeMinor, "6300");
  assert.equal(calls.quoteCreate.length, 1);
  assert.equal(calls.quoteCreate[0].inputSnapshot.source, "PLATFORM_OPERATIONAL_TARIFF");
  assert.deepEqual(
    calls.quoteCreate[0].inputSnapshot.operationalTariffAssessment.legs.map(leg => leg.type),
    ["LOCAL_PICKUP", "INTERSTATE_TRANSPORT", "FINAL_MILE"],
  );
  assert.equal(calls.quoteCreate[0].chargeBreakdown.operationalLegCharges.length, 3);
  assert.equal("tariff" in calls.quoteCreate[0].chargeBreakdown.operationalLegCharges[0].packages[0], false);
  assert.equal(calls.quoteCreate[0].chargeBreakdown.operationalLegCharges[0].packages[0].customerChargeMinor, "1000");
});

test("does not issue a quote when exact-scope operational availability is missing", async () => {
  const { service, calls } = makeHarness({ missingScope: "HUB_PAIR" });
  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  assert.equal(result.assessment.status, "NO_COVERAGE");
  assert.equal(result.quote, null);
  assert.equal(calls.quoteCreate.length, 0);
});

test("accepts an unchanged operational quote and flags each leg for execution review", async () => {
  const { service, calls } = makeHarness();
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });

  assert.equal(accepted.booking.status, "AWAITING_PARTNER_ASSIGNMENT");
  assert.equal(accepted.booking.customerPayableMinor, "6300");
  assert.equal(accepted.deliveryPlan.routeMode, "HUB_ASSISTED");
  assert.equal(accepted.deliveryPlan.legs.length, 3);
  assert.ok(calls.deliveryLegCreate.every(leg => leg.status === "PLANNED"));
  assert.ok(calls.deliveryLegCreate.every(leg => leg.metadata.requiresOperationalReview === true));
  assert.ok(calls.deliveryLegCreate.every(leg => leg.metadata.executionReadiness === "NOT_ASSESSED"));
  assert.equal(calls.bookingEvents.length, 1);
  const acceptedBookingUpdate = calls.bookingUpdate.find(call =>
    call.data.status === "AWAITING_PARTNER_ASSIGNMENT"
  );
  assert.ok(acceptedBookingUpdate, "acceptance must persist the booking transition");
  const persistedPricingSnapshot = acceptedBookingUpdate.data.pricingSnapshot;
  assert.equal(persistedPricingSnapshot.executionReadiness.status, "NOT_ASSESSED");
  assert.equal(Object.hasOwn(persistedPricingSnapshot, "driverPayoutMinor"), false);
  assert.equal(Object.hasOwn(persistedPricingSnapshot, "partnerExecutionCostMinor"), false);
});

test("rejects acceptance when an operational tariff changes after quote issuance", async () => {
  const { service, tariffs, calls } = makeHarness();
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  tariffs.find(item => item.id === "linehaul").customerChargeMinor = 2500n;

  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(accepted.conflict.code, "OPERATIONAL_TARIFF_CHANGED");
  assert.equal(calls.deliveryLegCreate.length, 0);
});


test("rejects acceptance when the resolved hub route changes after quote issuance", async () => {
  const { service, hubRecords, calls } = makeHarness();
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  hubRecords.splice(0, hubRecords.length);

  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(accepted.conflict.code, "QUOTE_ROUTE_CHANGED");
  assert.equal(calls.deliveryLegCreate.length, 0);
});

test("does not accept an operational quote after its expiry", async () => {
  const { service, calls } = makeHarness();
  const issued = await service.createQuote({
    bookingId: booking.id, userId: booking.senderId, expiresInMinutes: 0,
  });
  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(accepted.conflict.code, "QUOTE_NOT_ACTIVE");
  assert.equal(calls.deliveryLegCreate.length, 0);
});

test("acceptance replay returns the existing delivery plan without duplicating legs", async () => {
  const { service, calls } = makeHarness();
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  const first = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  const second = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(first.quote.status, "ACCEPTED");
  assert.equal(second.quote.status, "ACCEPTED");
  assert.equal(second.deliveryPlan.legs.length, 3);
  assert.equal(calls.deliveryLegCreate.length, 3);
  assert.equal(calls.bookingEvents.length, 1);
});


test("canonical customer hub-assisted quote snapshots and revalidates corridor policy", async () => {
  const { service, bookingRecord, corridor, calls } = makeHarness({ canonical: true });
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  assert.equal(issued.assessment.status, "QUOTED");
  assert.equal(calls.quoteCreate[0].inputSnapshot.routeSnapshot.geographicResolution.corridor.id, "corridor-a-to-b");
  assert.deepEqual(
    calls.quoteCreate[0].inputSnapshot.operationalTariffAssessment.legs.map(leg => leg.geographicEndpointId),
    ["endpoint-lga-a", null, "endpoint-lga-b"],
  );
  corridor.policyVersion = 2;
  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(accepted.conflict.code, "OPERATIONAL_TARIFF_CHANGED");
  assert.equal(calls.deliveryLegCreate.length, 0);
  assert.equal(bookingRecord.status, "DRAFT");
});

test("canonical customer hub-assisted quote accepts when only resolver time advances", async () => {
  const { service, bookingRecord, calls, advanceClock } = makeHarness({ canonical: true });
  const issued = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  advanceClock(1000);
  const accepted = await service.acceptQuote({
    bookingId: booking.id, quoteId: issued.quote.id, userId: booking.senderId,
  });
  assert.equal(accepted.booking.status, "AWAITING_PARTNER_ASSIGNMENT");
  // The public acceptance response intentionally returns a lean booking view.
  // Verify the persisted commercial snapshot on the booking record instead.
  assert.equal(bookingRecord.pricingSnapshot.routeSnapshot.geographicResolution.corridor.id, "corridor-a-to-b");
  assert.deepEqual(
    bookingRecord.pricingSnapshot.routeSnapshot.legs.map(leg => leg.geographicEndpointId),
    ["endpoint-lga-a", undefined, "endpoint-lga-b"],
  );
  assert.equal(calls.deliveryLegCreate.length, 3);
  assert.equal(bookingRecord.status, "AWAITING_PARTNER_ASSIGNMENT");
});

test("canonical customer hub-assisted quote does not fall back to legacy LOCAL_ZONE tariffs", async () => {
  const { service, tariffs, calls } = makeHarness({ canonical: true });
  tariffs.splice(0, 1, tariff("LOCAL_ZONE", "LOCAL_PICKUP", { serviceZoneId: "zone-a" }, "legacy-pickup", 1000));
  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  assert.equal(result.assessment.status, "NO_COVERAGE");
  assert.equal(result.quote, null);
  assert.equal(calls.quoteCreate.length, 0);
});

test("customer hub-assisted quote fails closed on partial canonical endpoint identity", async () => {
  const { service, bookingRecord, calls } = makeHarness({ canonical: true });
  bookingRecord.destinationLgaId = null;
  const result = await service.createQuote({ bookingId: booking.id, userId: booking.senderId });
  assert.equal(result.assessment.status, "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE");
  assert.equal(result.quote, null);
  assert.equal(calls.quoteCreate.length, 0);
});
