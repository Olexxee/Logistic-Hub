import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";
import { serviceZoneBoundariesOverlap, serviceZoneBoundaryContainsValidated } from "../src/modules/geography/geojson-boundary.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";

const now = new Date("2026-11-09T12:00:00.000Z");
const squareA = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
const squareOverlap = { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] };
const squareTouch = { type: "Polygon", coordinates: [[[4, 6], [5, 6], [5, 7], [4, 7], [4, 6]]] };
const squareAway = { type: "Polygon", coordinates: [[[8, 6], [9, 6], [9, 7], [8, 7], [8, 6]]] };

test("boundary overlap detection identifies area overlap and shared edges", () => {
  assert.equal(serviceZoneBoundariesOverlap(squareA, squareOverlap), true);
  assert.equal(serviceZoneBoundariesOverlap(squareA, squareTouch), true);
  assert.equal(serviceZoneBoundariesOverlap(squareA, squareAway), false);
});

test("boundary overlap detection respects a containing polygon hole", () => {
  const withHole = { type: "Polygon", coordinates: [
    [[3, 6], [7, 6], [7, 10], [3, 10], [3, 6]],
    [[4, 7], [6, 7], [6, 9], [4, 9], [4, 7]],
  ] };
  const insideHole = { type: "Polygon", coordinates: [[[4.5, 7.5], [5.5, 7.5], [5.5, 8.5], [4.5, 8.5], [4.5, 7.5]]] };
  assert.equal(serviceZoneBoundariesOverlap(withHole, insideHole), false);
});

test("canonical containment respects concavity, holes and MultiPolygon components", () => {
  const concave = { type: "Polygon", coordinates: [[[3, 6], [5, 6], [5, 7], [4, 7], [4, 8], [3, 8], [3, 6]]] };
  const insideConcaveArm = { type: "Polygon", coordinates: [[[3.2, 7.2], [3.8, 7.2], [3.8, 7.8], [3.2, 7.8], [3.2, 7.2]]] };
  const inConcaveNotch = { type: "Polygon", coordinates: [[[4.2, 7.2], [4.8, 7.2], [4.8, 7.8], [4.2, 7.8], [4.2, 7.2]]] };
  assert.equal(serviceZoneBoundaryContainsValidated(concave, insideConcaveArm), true);
  assert.equal(serviceZoneBoundaryContainsValidated(concave, inConcaveNotch), false);

  const withHole = { type: "Polygon", coordinates: [
    [[3, 6], [7, 6], [7, 10], [3, 10], [3, 6]],
    [[4, 7], [6, 7], [6, 9], [4, 9], [4, 7]],
  ] };
  const insideHole = { type: "Polygon", coordinates: [[[4.5, 7.5], [5.5, 7.5], [5.5, 8.5], [4.5, 8.5], [4.5, 7.5]]] };
  assert.equal(serviceZoneBoundaryContainsValidated(withHole, insideHole), false);

  const multi = { type: "MultiPolygon", coordinates: [
    [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
    [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]],
  ] };
  const inSecondComponent = { type: "Polygon", coordinates: [[[5.2, 6.2], [5.8, 6.2], [5.8, 6.8], [5.2, 6.8], [5.2, 6.2]]] };
  assert.equal(serviceZoneBoundaryContainsValidated(multi, inSecondComponent), true);
});

function zone(id, options = {}) {
  return {
    id, code: id.toUpperCase(), name: id, isActive: options.isActive ?? true,
    stateId: options.stateId ?? "state-1", lgaId: options.lgaId === undefined ? "lga-1" : options.lgaId,
    coverageScope: options.coverageScope ?? (options.lgaId === null ? "STATE_WIDE" : "SELECTED_LGAS"),
    lgaAssociations: options.lgaAssociations ?? (options.lgaId === null ? [] : [{ lgaId: options.lgaId ?? "lga-1", lga: { id: options.lgaId ?? "lga-1", code: "LGA-1", name: "Test LGA" } }]),
    boundaryGeoJson: options.boundaryGeoJson === undefined ? squareA : options.boundaryGeoJson,
    state: { id: "state-1", code: "NG-LA", name: "Lagos", isActive: options.geographyActive ?? true, country: { isActive: true } },
    lga: options.lgaId === null ? null : { id: options.lgaId ?? "lga-1", code: "IKEJA", name: "Ikeja" },
    availability: Array.isArray(options.availability) ? options.availability : options.availability === false ? [] : [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }, ...(options.extraAvailability ?? [])],
    coverage: options.coverage === false ? [] : [{ id: "coverage-1", serviceType: "PARCEL_DELIVERY" }, ...(options.extraCoverage ?? [])],
    pricingRules: options.pricing === false ? [] : [{ id: "pricing-1", serviceType: "PARCEL_DELIVERY" }, ...(options.extraPricingRules ?? [])],
  };
}

function serviceFor(
  zones,
  globalPricingRules = [],
  canonicalLgaBoundary = {"type":"Polygon","coordinates":[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]},
  canonicalLgaBoundaries = [canonicalLgaBoundary],
) {
  const canonicalState = {
    id: "state-1", countryId: "country-1", code: "NG-XX", name: "Test State",
    isActive: true, country: { code: "NG" },
    lgas: canonicalLgaBoundaries.map((_, index) => ({
      id: `lga-${index + 1}`, stateId: "state-1", code: `LGA-${index + 1}`,
      name: index === 0 ? "Test LGA" : `Test LGA ${index + 1}`,
    })),
  };
  const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: [canonicalState] });
  return createServiceZonesAdminService({
    clock: () => now,
    prismaClient: {
      serviceZone: { findMany: async () => zones },
      pricingRule: { findMany: async () => globalPricingRules },
      platformRouteRate: { findMany: async () => [] },
      platformRouteAvailability: { findMany: async () => [] },
      administrativeBoundaryDataset: { findFirst: async () => ({
        id: "verified-dataset", sourceVersion: "grid3-test-v1", verificationStatus: "VERIFIED",
        verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
        verificationCanonicalSnapshotDigest: canonicalSnapshotDigest,
      }) },
      administrativeBoundaryFeature: { findMany: async ({ where }) => [
        { id: "state-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-1", geometry: canonicalLgaBoundary },
        ...canonicalLgaBoundaries.map((geometry, index) => ({
          id: index === 0 ? "lga-feature" : `lga-feature-${index + 1}`,
          datasetId: where.datasetId, level: "LGA",
          sourceCode: `LGA-${index + 1}`, parentSourceCode: "STATE-1", geometry,
        })),
      ] },
      administrativeBoundaryStateMapping: { findMany: async ({ where }) => [
        { id: "state-map", datasetId: where.datasetId, featureId: "state-feature", stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      ] },
      administrativeBoundaryLgaMapping: { findMany: async ({ where }) => canonicalLgaBoundaries.map((_, index) => ({
        id: index === 0 ? "lga-map" : `lga-map-${index + 1}`, datasetId: where.datasetId,
        featureId: index === 0 ? "lga-feature" : `lga-feature-${index + 1}`,
        stateId: "state-1", lgaId: `lga-${index + 1}`, reviewStatus: "APPROVED",
        canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
      })) },
      state: { findMany: async () => [canonicalState] },
    },
  });
}

test("readiness marks active overlapping parcel zones blocked for the current service", async () => {
  const result = await serviceFor([zone("zone-a"), zone("zone-b", { boundaryGeoJson: squareOverlap })]).listReadiness();
  assert.equal(result.summary.totalZones, 2);
  assert.equal(result.summary.activeBoundaryOverlapCount, 1);
  assert.equal(result.summary.bookingReadyZones, 0);
  assert.equal(result.zones.every(item => item.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP")), true);
  assert.equal(result.overlapWarnings[0].severity, "BLOCKING");
  assert.equal(result.overlapWarnings[0].affectsCurrentService, true);
});

test("inactive zone readiness is blocked when it overlaps an active zone offering the same service", async () => {
  const result = await serviceFor([
    zone("active-zone"),
    zone("inactive-candidate", { isActive: false, boundaryGeoJson: squareOverlap }),
  ]).listReadiness();
  const candidate = result.zones.find(item => item.id === "inactive-candidate");
  assert.equal(candidate.zoneActivationReady, false);
  assert.equal(candidate.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP"), true);
  assert.deepEqual(candidate.activationConflicts, [{
    id: "active-zone",
    code: "ACTIVE-ZONE",
    name: "active-zone",
  }]);
});

test("readiness allows a contained LGA parcel zone and state-wide fallback", async () => {
  const outer = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
  const inner = { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] };
  const result = await serviceFor([
    zone("state-wide", { lgaId: null, boundaryGeoJson: outer }),
    zone("lga-specific", { lgaId: "lga-1", boundaryGeoJson: inner }),
  ]).listReadiness();
  assert.equal(result.overlapWarnings.length, 0);
  assert.equal(result.summary.bookingReadyZones, 2);
});
test("readiness blocks an LGA zone whose full polygon crosses the canonical LGA boundary", async () => {
  const canonical = { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] };
  const result = await serviceFor([zone("protruding-zone")], [], canonical).listReadiness();
  assert.equal(result.zones[0].canonicalLgaContainment.status, "OUTSIDE_CANONICAL_LGA");
  assert.equal(result.zones[0].blockers.includes("SERVICE_ZONE_LGA_BOUNDARY_MISMATCH"), true);
  assert.equal(result.zones[0].bookingReady, false);
  assert.equal(result.zones[0].zoneActivationReady, false);
});

test("readiness treats overlap as a warning when one zone has no effective service availability", async () => {
  const result = await serviceFor([zone("zone-a"), zone("zone-b", { boundaryGeoJson: squareOverlap, availability: false })]).listReadiness();
  assert.equal(result.overlapWarnings[0].severity, "WARNING");
  assert.equal(result.overlapWarnings[0].affectsCurrentService, false);
  assert.equal(result.overlapWarnings[0].code, "ACTIVE_ZONE_BOUNDARY_OVERLAP");
  assert.equal(result.zones[0].bookingReady, true);
  assert.equal(result.zones[1].bookingReady, false);
  assert.equal(result.zones[0].blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP"), false);
});

test("parcel zone readiness separates activation from corridor pricing and driver coverage", async () => {
  const result = await serviceFor([
    zone("ready-no-coverage", { coverage: false }),
    zone("missing-boundary", { boundaryGeoJson: null }),
    zone("missing-pricing", { pricing: false, boundaryGeoJson: squareAway }),
    zone("inactive-availability", { availability: false, boundaryGeoJson: { type: "Polygon", coordinates: [[[11, 6], [12, 6], [12, 7], [11, 7], [11, 6]]] } }),
    zone("inactive-geography", { geographyActive: false, boundaryGeoJson: { type: "Polygon", coordinates: [[[14, 6], [15, 6], [15, 7], [14, 7], [14, 6]]] } }),
  ]).listReadiness();
  const byId = Object.fromEntries(result.zones.map(item => [item.id, item]));
  assert.equal(byId["ready-no-coverage"].bookingReady, true);
  assert.equal(byId["ready-no-coverage"].dispatchCoverageConfigured, false);
  assert.equal(byId["ready-no-coverage"].zoneActivationReady, true, "dispatch coverage is separate from geographic zone activation");
  assert.equal(byId["missing-boundary"].blockers.includes("BOUNDARY_MISSING"), true);
  assert.equal(byId["missing-pricing"].pricingConfigured, false);
  assert.equal(byId["missing-pricing"].blockers.includes("PRICING_UNAVAILABLE"), false);
  assert.equal(byId["missing-pricing"].bookingReady, true);
  assert.equal(byId["missing-pricing"].corridorPricingRequired, true);
  assert.equal(byId["inactive-availability"].blockers.includes("SERVICE_AVAILABILITY_INACTIVE"), true);
  assert.equal(byId["inactive-geography"].blockers.includes("GEOGRAPHY_INACTIVE"), true);
  assert.equal(result.summary.zonesWithoutDispatchCoverage, 1);
});

test("readiness reports invalid stored boundaries without crashing the full audit", async () => {
  const result = await serviceFor([zone("bad-boundary", { boundaryGeoJson: { type: "Polygon", coordinates: [] } })]).listReadiness();
  assert.equal(result.zones[0].boundary.status, "INVALID");
  assert.equal(result.zones[0].blockers.includes("BOUNDARY_INVALID"), true);
  assert.equal(result.overlapWarnings.length, 0);
});
test("readiness recognizes an effective global pricing fallback", async () => {
  const result = await serviceFor([zone("zone-global-pricing", { pricing: false })], [{ id: "global-pricing-1", serviceType: "PARCEL_DELIVERY" }]).listReadiness();
  assert.equal(result.zones[0].pricingConfigured, true);
  assert.equal(result.zones[0].bookingReady, true);
});
test("readiness validates multi-LGA coverage against the union of canonical LGA boundaries", async () => {
  const result = await serviceFor([zone("multi-lga-zone", {
    coverageScope: "SELECTED_LGAS", lgaId: null,
    lgaAssociations: [
      { lgaId: "lga-1", lga: { id: "lga-1", code: "LGA-1", name: "Test LGA 1" } },
      { lgaId: "lga-2", lga: { id: "lga-2", code: "LGA-2", name: "Test LGA 2" } },
    ],
  })], [], undefined, [
    { type: "Polygon", coordinates: [[[3, 6], [3.5, 6], [3.5, 7], [3, 7], [3, 6]]] },
    { type: "Polygon", coordinates: [[[3.5, 6], [4, 6], [4, 7], [3.5, 7], [3.5, 6]]] },
  ]).listReadiness();
  const item = result.zones[0];
  assert.equal(item.coverageScope, "SELECTED_LGAS");
  assert.deepEqual(item.lgas.map(lga => lga.id), ["lga-1", "lga-2"]);
  assert.equal(item.canonicalLgaContainment.valid, true);
  assert.equal(item.canonicalLgaContainment.status, "VALID");
  assert.equal(item.blockers.includes("MULTI_LGA_BOOKING_RESOLUTION_PENDING"), false);
  assert.equal(item.bookingReady, true);
  assert.equal(item.zoneActivationReady, true);
});


test("activation readiness aggregates every enabled service instead of only the selected audit service", async () => {
  const passengerRide = { serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null };
  const candidate = zone("multi-service-zone", {
    isActive: false,
    extraAvailability: [passengerRide],
  });
  const result = await serviceFor([candidate]).listReadiness("PARCEL_DELIVERY");
  const assessment = result.zones[0];

  assert.equal(assessment.bookingReady, false, "the selected-service audit still reports the inactive zone");
  assert.equal(assessment.activationReadiness.ready, false);
  assert.equal(assessment.activationReadiness.services.find(item => item.serviceType === "PARCEL_DELIVERY").ready, true);
  assert.deepEqual(assessment.activationReadiness.services.find(item => item.serviceType === "PASSENGER_RIDE").blockers, ["PRICING_UNAVAILABLE"]);
  assert.equal(assessment.zoneActivationReady, false, "the zone cannot activate while any enabled service is not ready");
});


test("activation readiness detects overlaps in a non-selected enabled service", async () => {
  const rideAvailability = { serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null };
  const ridePrice = { id: "ride-price", serviceType: "PASSENGER_RIDE" };
  const active = zone("active-ride-zone", { extraAvailability: [rideAvailability], extraPricingRules: [ridePrice] });
  const candidate = zone("candidate-ride-zone", { isActive: false, boundaryGeoJson: squareOverlap, extraAvailability: [rideAvailability], extraPricingRules: [ridePrice] });
  const result = await serviceFor([active, candidate]).listReadiness("PARCEL_DELIVERY");
  const assessment = result.zones.find(item => item.id === "candidate-ride-zone");
  const rideCheck = assessment.activationReadiness.services.find(item => item.serviceType === "PASSENGER_RIDE");

  assert.equal(rideCheck.ready, false);
  assert.equal(rideCheck.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP"), true);
  assert.equal(assessment.zoneActivationReady, false);
});
