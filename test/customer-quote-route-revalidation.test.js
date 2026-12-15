import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";

const now = new Date("2026-11-17T01:00:00.000Z");

function routeSnapshot(routeMode, booking) {
  const origin = {
    serviceZoneId: "zone-a", code: "A", name: "Zone A",
    latitude: Number(booking.pickupLatitude), longitude: Number(booking.pickupLongitude),
  };
  const destination = {
    serviceZoneId: "zone-b", code: "B", name: "Zone B",
    latitude: Number(booking.destinationLatitude), longitude: Number(booking.destinationLongitude),
  };
  return {
    routeMode, origin, destination, originHub: null, destinationHub: null,
    legs: routeMode === "LOCAL_DIRECT" ? [] : [{
      sequence: 1, type: "INTERSTATE_TRANSPORT",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: null,
      origin: { latitude: origin.latitude, longitude: origin.longitude },
      destination: { latitude: destination.latitude, longitude: destination.longitude },
    }],
    routePlanVersion: 1,
  };
}

function reverseObjectKeys(value) {
  if (Array.isArray(value)) return value.map(reverseObjectKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseObjectKeys(item)]));
  }
  return value;
}

function makeHarness({ currentRouteMode, quotedRouteMode, source, reverseStoredSnapshot = false }) {
  const booking = {
    id: "booking-1", senderId: "sender-1", status: "DRAFT",
    currency: "NGN", publicReference: "LH-QUOTE-1",
    paymentStatus: "PENDING",
    pickupServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4, pickupLongitude: 4.2,
    destinationLatitude: 7.5, destinationLongitude: 4.3,
    parcelPackages: [{
      id: "package-1", packageSequence: 1, externalPackageRef: null,
      packageCategory: "DOCUMENT", weightGrams: 250,
      lengthMm: null, widthMm: null, heightMm: null,
    }],
  };
  const zones = [
    {
      id: "zone-a", code: "A", name: "Zone A", stateId: "state-a", lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
      boundaryGeoJson: { type: "Polygon", coordinates: [[[4.1, 7.3], [4.25, 7.3], [4.25, 7.45], [4.1, 7.45], [4.1, 7.3]]] },
    },
    {
      id: "zone-b", code: "B", name: "Zone B",
      stateId: currentRouteMode === "LOCAL_DIRECT" ? "state-a" : "state-b",
      lgaAssociations: [{ stateId: currentRouteMode === "LOCAL_DIRECT" ? "state-a" : "state-b", lgaId: "lga-b", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
      boundaryGeoJson: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.4, 7.45], [4.4, 7.6], [4.25, 7.6], [4.25, 7.45]]] },
    },
  ];
  const quote = {
    id: "quote-1", parcelBookingId: booking.id, version: 1, status: "OFFERED",
    currency: "NGN", transportChargeMinor: 1000n,
    collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n,
    otherChargesMinor: 0n, totalCustomerChargeMinor: 1200n,
    chargeBreakdown: {}, expiresAt: new Date(now.getTime() + 15 * 60_000),
    offeredAt: now, acceptedAt: null, partnerAgreementId: source === "PARTNER_RATE_CARD" ? "agreement-1" : null,
    partnerRateId: source === "PARTNER_RATE_CARD" ? "partner-rate-1" : null,
    inputSnapshot: {
      source,
      routeSnapshot: reverseStoredSnapshot
        ? reverseObjectKeys(routeSnapshot(quotedRouteMode, booking))
        : routeSnapshot(quotedRouteMode, booking),
      packageRateSnapshot: [],
      partnerRateSnapshots: [],
      driverPayoutMinor: "700",
    },
    parcelBooking: booking,
  };
  const canonicalSnapshotKey = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
  const stateA = { type: "Polygon", coordinates: [[[4.0, 7.2], [4.25, 7.2], [4.25, 7.45], [4.0, 7.45], [4.0, 7.2]]] };
  const stateB = { type: "Polygon", coordinates: [[[4.25, 7.45], [4.5, 7.45], [4.5, 7.7], [4.25, 7.7], [4.25, 7.45]]] };
  const localState = { type: "Polygon", coordinates: [[[4.0, 7.2], [4.5, 7.2], [4.5, 7.7], [4.0, 7.7], [4.0, 7.2]]] };
  const split = currentRouteMode !== "LOCAL_DIRECT";
  const administrativeFeatures = split ? [
    { id: "state-a-feature", datasetId: "verified-dataset", level: "STATE", sourceCode: "STATE-A", geometry: stateA },
    { id: "state-b-feature", datasetId: "verified-dataset", level: "STATE", sourceCode: "STATE-B", geometry: stateB },
    { id: "lga-a-feature", datasetId: "verified-dataset", level: "LGA", sourceCode: "LGA-A", parentSourceCode: "STATE-A", geometry: stateA },
    { id: "lga-b-feature", datasetId: "verified-dataset", level: "LGA", sourceCode: "LGA-B", parentSourceCode: "STATE-B", geometry: stateB },
  ] : [
    { id: "state-a-feature", datasetId: "verified-dataset", level: "STATE", sourceCode: "STATE-A", geometry: localState },
    { id: "lga-a-feature", datasetId: "verified-dataset", level: "LGA", sourceCode: "LGA-A", parentSourceCode: "STATE-A", geometry: { type: "Polygon", coordinates: [[[4.0, 7.2], [4.25, 7.2], [4.25, 7.45], [4.0, 7.45], [4.0, 7.2]]] } },
    { id: "lga-b-feature", datasetId: "verified-dataset", level: "LGA", sourceCode: "LGA-B", parentSourceCode: "STATE-A", geometry: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.5, 7.45], [4.5, 7.7], [4.25, 7.7], [4.25, 7.45]]] } },
  ];
  const administrativeMappings = split ? {
    states: [{ featureId: "state-a-feature", stateId: "state-a" }, { featureId: "state-b-feature", stateId: "state-b" }],
    lgas: [{ featureId: "lga-a-feature", stateId: "state-a", lgaId: "lga-a" }, { featureId: "lga-b-feature", stateId: "state-b", lgaId: "lga-b" }],
  } : {
    states: [{ featureId: "state-a-feature", stateId: "state-a" }],
    lgas: [
      { featureId: "lga-a-feature", stateId: "state-a", lgaId: "lga-a" },
      { featureId: "lga-b-feature", stateId: "state-a", lgaId: "lga-b" },
    ],
  };
  const calls = { quoteUpdates: [], bookingUpdates: [], legCreates: [] };
  const tx = {
    shipmentQuote: {
      findFirst: async () => quote,
      updateMany: async args => { calls.quoteUpdates.push(args); return { count: 1 }; },
    },
    parcelBooking: {
      updateMany: async args => { calls.bookingUpdates.push(args); return { count: 1 }; },
    },
    serviceZone: { findMany: async () => zones.map(zone => ({ ...zone, state: { id: zone.stateId }, lga: null })) },
    state: { findMany: async () => [] },
    administrativeBoundaryDataset: { findFirst: async () => ({
      id: "verified-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion: "2026.06", verificationStatus: "VERIFIED",
      verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    }) },
    administrativeBoundaryFeature: { findMany: async () => administrativeFeatures },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => administrativeMappings.states.map((row, index) => ({
      id: `state-map-${index}`, datasetId: where.datasetId, ...row,
      reviewStatus: "APPROVED", canonicalSnapshotKey,
    })) },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => administrativeMappings.lgas.map((row, index) => ({
      id: `lga-map-${index}`, datasetId: where.datasetId, ...row,
      reviewStatus: "APPROVED", canonicalSnapshotKey,
    })) },
    hubPoint: { findMany: async () => [] },
    platformRouteAvailability: { findFirst: async () => null },
    platformRouteRate: { findMany: async () => [] },
    deliveryLeg: { create: async args => { calls.legCreates.push(args); return args.data; } },
    bookingEvent: { create: async () => ({}) },
  };
  const prismaClient = { $transaction: async work => work(tx) };
  return {
    service: createCustomerShipmentQuotesService({ prismaClient, clock: () => now }),
    calls,
  };
}

test("rejects a LOCAL_DIRECT quote when the route now resolves as END_TO_END", async () => {
  const { service, calls } = makeHarness({
    quotedRouteMode: "LOCAL_DIRECT", currentRouteMode: "END_TO_END",
    source: "PLATFORM_ROUTE_RATE",
  });

  const result = await service.acceptQuote({
    bookingId: "booking-1", quoteId: "quote-1", userId: "sender-1",
  });

  assert.equal(result.conflict.code, "QUOTE_ROUTE_CHANGED");
  assert.equal(calls.quoteUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.legCreates.length, 0);
});

test("rejects an END_TO_END quote when the route now resolves as LOCAL_DIRECT", async () => {
  const { service, calls } = makeHarness({
    quotedRouteMode: "END_TO_END", currentRouteMode: "LOCAL_DIRECT",
    source: "PARTNER_RATE_CARD",
  });

  const result = await service.acceptQuote({
    bookingId: "booking-1", quoteId: "quote-1", userId: "sender-1",
  });

  assert.equal(result.conflict.code, "QUOTE_ROUTE_CHANGED");
  assert.equal(calls.quoteUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.legCreates.length, 0);
});


test("compares persisted route snapshots independent of JSON object key order", async () => {
  const { service } = makeHarness({
    quotedRouteMode: "LOCAL_DIRECT", currentRouteMode: "LOCAL_DIRECT",
    source: "PLATFORM_ROUTE_RATE", reverseStoredSnapshot: true,
  });

  const result = await service.acceptQuote({
    bookingId: "booking-1", quoteId: "quote-1", userId: "sender-1",
  });

  assert.equal(result.conflict.code, "PLATFORM_TARIFF_CHANGED");
});
