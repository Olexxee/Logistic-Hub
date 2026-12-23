import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";
import { resolveServiceZoneForAdministrativeLocation } from "../src/modules/geography/service-zone-resolution.js";

const now = new Date("2026-11-09T12:00:00.000Z");

function zone(id, {
  stateId = "state-1", isActive = true, availability = true, serviceType = "PARCEL_DELIVERY",
  pricingRules = [], geographyActive = true, boundaryGeoJson = null, lgaAssociations = [],
} = {}) {
  return {
    id, code: id.toUpperCase(), name: id, stateId, isActive, boundaryGeoJson,
    state: { id: stateId, code: "NG-XX", name: "Test State", isActive: geographyActive, country: { isActive: true } },
    availability: availability ? [{ serviceType, isEnabled: true, startsAt: null, endsAt: null }] : [],
    coverage: [], pricingRules, lgaAssociations,
  };
}

function serviceFor(zones, globalPricingRules = [], canonicalCorridors = [], canonicalRates = [], canonicalAvailability = []) {
  const prismaClient = {
    serviceZone: { findMany: async () => zones },
    pricingRule: { findMany: async () => globalPricingRules },
    geographicCorridor: { findMany: async () => canonicalCorridors },
    platformRouteRate: { findMany: async args => args.where.geographicCorridorId ? canonicalRates : [] },
    platformRouteAvailability: { findMany: async args => args.where.geographicCorridorId ? canonicalAvailability : [] },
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

test("State endpoint configuration readiness does not require State-level service availability", async () => {
  const report = await serviceFor([zone("lagos-zone", { availability: false, boundaryGeoJson: null })]).listRoutePricingOptions();
  assert.equal(report[0].boundary.status, "NOT_REQUIRED");
  assert.equal(report[0].parcelAvailabilityEffective, false);
  assert.equal(report[0].routeAvailabilityEligible, true);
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

test("State region activation readiness does not require a service to be enabled", async () => {
  const report = await serviceFor([zone("state-zone", { availability: false })]).listReadiness();
  assert.equal(report.zones[0].zoneActivationReady, true);
  assert.deepEqual(report.zones[0].activationReadiness.blockers, []);
});

test("Passenger Ride service readiness is independent of fare configuration", async () => {
  const report = await serviceFor([
    zone("state-zone", { serviceType: "PASSENGER_RIDE", pricingRules: [] }),
  ]).listReadiness("PASSENGER_RIDE");
  assert.equal(report.zones[0].zoneActivationReady, true);
  assert.equal(report.zones[0].activationReadiness.blockers.includes("PRICING_UNAVAILABLE"), false);
  assert.equal(report.zones[0].activationReadiness.services[0].pricingRequiredForActivation, false);
  assert.equal(report.zones[0].activationReadiness.services[0].commercialPricingConfigured, false);
});

test("effective global fare configuration is reported separately from service readiness", async () => {
  const report = await serviceFor([
    zone("state-zone", { serviceType: "PASSENGER_RIDE" }),
  ], [{ id: "global-pricing", serviceType: "PASSENGER_RIDE" }]).listReadiness("PASSENGER_RIDE");
  assert.equal(report.zones[0].zoneActivationReady, true);
  assert.equal(report.zones[0].activationReadiness.services[0].commercialPricingConfigured, true);
});

test("hub and business service availability is not incorrectly gated by legacy ride PricingRule", async () => {
  for (const serviceType of ["HUB_POINT", "BUSINESS_LOGISTICS"]) {
    const report = await serviceFor([
      zone("state-zone", { serviceType, pricingRules: [] }),
    ]).listReadiness(serviceType);
    assert.equal(report.zones[0].zoneActivationReady, true, serviceType);
    assert.equal(report.zones[0].activationReadiness.services[0].pricingRequiredForActivation, false);
    assert.equal(report.zones[0].activationReadiness.services[0].commercialPricingConfigured, false);
  }
});


test("LGA readiness is evaluated from explicit membership and per-LGA service availability", async () => {
  const osunZone = zone("osun-zone", {
    serviceType: "PARCEL_DELIVERY",
    lgaAssociations: [
      { lgaId: "ife-central", lga: { id: "ife-central", code: "NG-OS-IS", name: "Ife Central" }, serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }] },
      { lgaId: "osogbo", lga: { id: "osogbo", code: "NG-OS-OSU", name: "Osogbo" }, serviceAvailabilities: [] },
    ],
  });
  const report = await serviceFor([osunZone]).listReadiness("PARCEL_DELIVERY");
  const [ife, osogbo] = report.zones[0].lgaServiceReadiness;
  assert.equal(ife.ready, true);
  assert.equal(ife.serviceEnabled, true);
  assert.equal(osogbo.ready, false);
  assert.equal(osogbo.serviceEnabled, false);
  assert.equal(report.summary.totalSelectedLgas, 2);
  assert.equal(report.summary.serviceReadyLgas, 1);
  assert.equal(report.summary.blockedLgas, 1);
});

function canonicalEndpoint(scope, stateId, lgaId = null) {
  return {
    id: `${scope}-${lgaId ?? stateId}`,
    scope,
    stateId,
    lgaId,
    canonicalKey: scope === "LGA" ? `LGA:${lgaId}` : `STATE:${stateId}`,
    state: { id: stateId, code: "NG-XX", name: "Test State", isActive: true, country: { isActive: true } },
    lga: lgaId ? { id: lgaId, code: lgaId.toUpperCase(), name: lgaId, stateId } : null,
  };
}

function canonicalCorridor({ id = "corridor-1", origin, destination, isEnabled = true } = {}) {
  return {
    id, serviceType: "PARCEL_DELIVERY", isEnabled, startsAt: null, endsAt: null,
    allowsLgaFallback: false, policyVersion: 1,
    originEndpointId: "origin-endpoint", destinationEndpointId: "destination-endpoint",
    originEndpoint: origin, destinationEndpoint: destination,
  };
}

test("canonical LGA corridor readiness separates policy, route availability and effective tariffs", async () => {
  const lgaServices = ["lga-origin", "lga-destination"].map(lgaId => ({
    lgaId,
    lga: { id: lgaId, code: lgaId.toUpperCase(), name: lgaId },
    serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
  }));
  const zones = [zone("osun-zone", { lgaAssociations: lgaServices })];
  const corridor = canonicalCorridor({
    origin: canonicalEndpoint("LGA", "state-1", "lga-origin"),
    destination: canonicalEndpoint("LGA", "state-1", "lga-destination"),
  });
  const availability = { id: "availability-1", geographicCorridorId: corridor.id, isEnabled: true, startsAt: null, endsAt: null };
  const rate = {
    id: "rate-1", geographicCorridorId: corridor.id, parcelCategory: "documents",
    minWeightGrams: 1, maxWeightGrams: 1000, status: "ACTIVE",
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveUntil: null,
    publishedAt: new Date("2026-01-01T00:00:00.000Z"), currency: "NGN",
  };
  const report = await serviceFor(zones, [], [corridor], [rate], [availability]).listReadiness();
  const item = report.canonicalCorridors[0];
  assert.equal(item.status, "CONFIGURED");
  assert.equal(item.routeConfigurationReady, true);
  assert.equal(item.platformTariffReady, true);
  assert.equal(item.origin.serviceabilityReady, true);
  assert.equal(item.destination.serviceabilityReady, true);
  assert.equal(report.summary.canonicalCorridors.routeConfigurationReady, 1);
  assert.equal(report.summary.canonicalCorridors.platformTariffReady, 1);
});

test("canonical route availability without an effective platform tariff remains a distinct platform tariff blocker", async () => {
  const zones = [zone("osun-zone", { lgaAssociations: [
    { lgaId: "lga-origin", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
    { lgaId: "lga-destination", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
  ] })];
  const corridor = canonicalCorridor({
    origin: canonicalEndpoint("LGA", "state-1", "lga-origin"),
    destination: canonicalEndpoint("LGA", "state-1", "lga-destination"),
  });
  const availability = { id: "availability-1", geographicCorridorId: corridor.id, isEnabled: true, startsAt: null, endsAt: null };
  const report = await serviceFor(zones, [], [corridor], [], [availability]).listReadiness();
  const item = report.canonicalCorridors[0];
  assert.equal(item.routeConfigurationReady, true);
  assert.equal(item.platformTariffReady, false);
  assert.ok(item.blockers.includes("NO_EFFECTIVE_PLATFORM_TARIFF"));
  assert.equal(report.summary.canonicalCorridors.availableWithoutEffectivePlatformTariff, 1);
});

test("canonical LGA corridors fail closed when an endpoint is not selected or serviceable", async () => {
  const corridor = canonicalCorridor({
    origin: canonicalEndpoint("LGA", "state-1", "unselected-lga"),
    destination: canonicalEndpoint("LGA", "state-1", "other-unselected-lga"),
  });
  const report = await serviceFor([zone("osun-zone")], [], [corridor]).listReadiness();
  const item = report.canonicalCorridors[0];
  assert.equal(item.routeConfigurationReady, false);
  assert.ok(item.blockers.includes("LGA_NOT_SELECTED_IN_SERVICE_REGION"));
  assert.ok(item.blockers.includes("ROUTE_AVAILABILITY_NOT_CONFIGURED"));
});

test("State-scope canonical corridors defer LGA serviceability to booking-time resolution", async () => {
  const corridor = canonicalCorridor({
    origin: canonicalEndpoint("STATE", "state-1"),
    destination: canonicalEndpoint("STATE", "state-2"),
  });
  const availability = { id: "availability-1", geographicCorridorId: corridor.id, isEnabled: true, startsAt: null, endsAt: null };
  const report = await serviceFor([], [], [corridor], [], [availability]).listReadiness();
  const item = report.canonicalCorridors[0];
  assert.equal(item.routeConfigurationReady, true);
  assert.equal(item.lgaResolutionRequired, true);
  assert.equal(item.status, "REQUIRES_LGA_RESOLUTION");
  assert.equal(item.origin.serviceabilityReady, null);
});
