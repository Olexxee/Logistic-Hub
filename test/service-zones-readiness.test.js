import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";
import { resolveServiceZoneForAdministrativeLocation } from "../src/modules/geography/service-zone-resolution.js";

const now = new Date("2026-11-09T12:00:00.000Z");

function zone(id, {
  stateId = "state-1", isActive = true, availability = true, serviceType = "PARCEL_DELIVERY",
  pricingRules = [], geographyActive = true, boundaryGeoJson = null,
} = {}) {
  return {
    id, code: id.toUpperCase(), name: id, stateId, isActive, boundaryGeoJson,
    state: { id: stateId, code: "NG-XX", name: "Test State", isActive: geographyActive, country: { isActive: true } },
    availability: availability ? [{ serviceType, isEnabled: true, startsAt: null, endsAt: null }] : [],
    coverage: [], pricingRules,
  };
}

function serviceFor(zones, globalPricingRules = []) {
  const prismaClient = {
    serviceZone: { findMany: async () => zones },
    pricingRule: { findMany: async () => globalPricingRules },
    platformRouteRate: { findMany: async () => [] },
    platformRouteAvailability: { findMany: async () => [] },
  };
  return createServiceZonesAdminService({ prismaClient, clock: () => now });
}

test("service-zone resolution requires explicit LGA membership", () => {
  const zones = [{
    ...zone("osun-zone"),
    lgaAssociations: [{ stateId: "state-1", lgaId: "lga-1" }],
  }];
  const selected = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-1", lgaId: "lga-1" });
  const unselected = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-1", lgaId: "lga-2" });
  assert.equal(selected.status, "resolved");
  assert.equal(selected.zone.id, "osun-zone");
  assert.equal(selected.resolution, "LGA_SERVICE");
  assert.equal(unselected.status, "not-found");
});

test("service-zone resolution fails closed when duplicate selected-LGA memberships exist", () => {
  const membership = { stateId: "state-1", lgaId: "lga-1" };
  const result = resolveServiceZoneForAdministrativeLocation(
    [
      { ...zone("osun-a"), lgaAssociations: [membership] },
      { ...zone("osun-b"), lgaAssociations: [membership] },
    ],
    { stateId: "state-1", lgaId: "lga-1" },
  );
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.zoneIds, ["osun-a", "osun-b"]);
});

test("readiness does not require a custom polygon or canonical boundary mapping", async () => {
  const report = await serviceFor([zone("state-zone", { boundaryGeoJson: null })]).listReadiness();
  assert.equal(report.zones[0].boundary.status, "NOT_REQUIRED");
  assert.equal(report.zones[0].canonicalAdministrativeContainment.status, "NOT_REQUIRED");
  assert.equal(report.zones[0].bookingReady, true);
  assert.equal(report.zones[0].zoneActivationReady, true);
  assert.deepEqual(report.overlapWarnings, []);
});

test("readiness blocks a duplicate active service zone for the same State", async () => {
  const report = await serviceFor([
    zone("active-zone"),
    zone("inactive-candidate", { isActive: false }),
  ]).listReadiness();
  const candidate = report.zones.find(item => item.id === "inactive-candidate");
  assert.equal(candidate.zoneActivationReady, false);
  assert.ok(candidate.activationReadiness.blockers.includes("STATE_SERVICE_ZONE_ALREADY_ACTIVE"));
  assert.ok(candidate.activationReadiness.blockers.includes("STATE_ZONE_CONSOLIDATION_REQUIRED"));
});

test("readiness still requires effective service availability", async () => {
  const report = await serviceFor([zone("state-zone", { availability: false })]).listReadiness();
  assert.equal(report.zones[0].zoneActivationReady, false);
  assert.ok(report.zones[0].activationReadiness.blockers.includes("SERVICE_AVAILABILITY_REQUIRED"));
});

test("non-parcel services still require pricing configuration", async () => {
  const report = await serviceFor([
    zone("state-zone", { serviceType: "PASSENGER_RIDE", pricingRules: [] }),
  ]).listReadiness("PASSENGER_RIDE");
  assert.ok(report.zones[0].activationReadiness.blockers.includes("PRICING_UNAVAILABLE"));
});

test("effective global pricing remains a valid fallback for non-parcel services", async () => {
  const report = await serviceFor([
    zone("state-zone", { serviceType: "PASSENGER_RIDE" }),
  ], [{ id: "global-pricing", serviceType: "PASSENGER_RIDE" }]).listReadiness("PASSENGER_RIDE");
  assert.equal(report.zones[0].zoneActivationReady, true);
});

test("hub and business service availability is not incorrectly gated by legacy ride PricingRule", async () => {
  for (const serviceType of ["HUB_POINT", "BUSINESS_LOGISTICS"]) {
    const report = await serviceFor([
      zone("state-zone", { serviceType, pricingRules: [] }),
    ]).listReadiness(serviceType);
    assert.equal(report.zones[0].zoneActivationReady, true, serviceType);
    assert.equal(report.zones[0].activationReadiness.services[0].pricingRequired, false);
    assert.equal(report.zones[0].activationReadiness.services[0].pricingConfigured, null);
  }
});
