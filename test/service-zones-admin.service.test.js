import test from "node:test";
import assert from "node:assert/strict";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import { loadOsunProvisionalCrosswalkArtifacts, OSUN_PROVISIONAL_SCOPE } from "../src/modules/geography/nigeria-osun-provisional-operational-scope.js";

const now = new Date("2026-10-31T12:00:00.000Z");
const square = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
const worldBoundary = {"type":"Polygon","coordinates":[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]};
const overlappingSquare = { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] };

function fixture({
  activeHubs = 0,
  availability = [{ id: "availability-1", serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
  lgaId = null,
  zoneActive = true,
  boundaryGeoJson = square,
  pricingRules = [{ id: "pricing-1", serviceZoneId: "zone-1" }],
  overlappingZones = [],
  canonicalLgaBoundary = worldBoundary,
  canonicalStateBoundary = worldBoundary,
  verifiedDataset = true,
  canonicalSnapshotDigest = null,
  provisionalDataset = null,
  provisionalFeatures = [],
  canonicalStatesOverride = null,
  zoneStateId = "state-1",
} = {}) {
  const zone = {
    id: "zone-1", stateId: zoneStateId, lgaId, code: "ZONE1", name: "Central Zone", isActive: zoneActive,
    boundaryGeoJson,
    state: { id: zoneStateId, isActive: true, country: { id: "country-1", isActive: true } },
    availability,
  };
  const canonicalStates = canonicalStatesOverride ?? [{ id: "state-1", countryId: "country-1", code: "NG-XX", name: "Test State", country: { code: "NG" }, lgas: [{ id: "lga-1", stateId: "state-1", code: "LGA-1", name: "Test LGA" }] }];
  let updatedZone = null;
  let upsertedAvailability = null;
  const auditEvents = [];
  let updateCalls = 0;
  let transactionOptions = null;
  const tx = {
    serviceZone: {
      findUnique: async () => zone,
      findMany: async () => overlappingZones,
      update: async ({ data }) => { updateCalls++; updatedZone = { ...zone, ...data }; return updatedZone; },
    },
    pricingRule: { findMany: async () => pricingRules },
    hubPoint: { count: async () => activeHubs },
    lGA: { findUnique: async ({ where }) => ({ id: where.id, stateId: "state-1" }) },
    serviceAvailability: {
      upsert: async ({ create, update }) => {
        upsertedAvailability = { id: "availability-1", ...create, ...update };
        return upsertedAvailability;
      },
    },
    administrativeBoundaryDataset: { findFirst: async ({ where }) => {
      if (where.verificationStatus === "VERIFIED") return verifiedDataset ? ({
        id: "verified-dataset", sourceVersion: "grid3-test-v1", verificationStatus: "VERIFIED",
        verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
        verificationCanonicalSnapshotDigest: canonicalSnapshotDigest ?? nigeriaCanonicalGeographySnapshotDigest({ canonicalStates }),
      }) : null;
      if (where.verificationStatus === "PENDING") return provisionalDataset;
      return null;
    } },
    administrativeBoundaryFeature: { findMany: async ({ where }) => provisionalDataset && where.datasetId === provisionalDataset.id
      ? provisionalFeatures
      : [
        { id: "state-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-1", geometry: canonicalStateBoundary },
        { id: "lga-feature", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-1", parentSourceCode: "STATE-1", geometry: canonicalLgaBoundary },
      ] },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => [
      { id: "state-map", datasetId: where.datasetId, featureId: "state-feature", stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => [
      { id: "lga-map", datasetId: where.datasetId, featureId: "lga-feature", stateId: "state-1", lgaId: "lga-1", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    state: { findMany: async () => canonicalStates.map(state => ({ ...state, isActive: true })) },
    operationalAuditEvent: { create: async ({ data }) => { auditEvents.push(data); return { id: "audit-1", ...data }; } },
  };
  const prismaClient = {
    serviceZone: { findMany: async () => [] },
    $transaction: async (callback, options) => { transactionOptions = options; return callback(tx); },
  };
  return {
    service: createServiceZonesAdminService({ prismaClient, clock: () => now }),
    get updatedZone() { return updatedZone; },
    get upsertedAvailability() { return upsertedAvailability; },
    get auditEvents() { return auditEvents; },
    get updateCalls() { return updateCalls; },
    get transactionOptions() { return transactionOptions; },
  };
}


test("Osun parcel-zone activation accepts the pinned provisional scope without verifying the national dataset", async () => {
  const artifacts = await loadOsunProvisionalCrosswalkArtifacts();
  const stateRow = artifacts.rows.find(row => row.level === "STATE" && row.source_code === "OS");
  const lgaRows = artifacts.rows.filter(row => row.level === "LGA" && row.source_parent_state_code === "OS");
  const stateId = "osun-state";
  const lgaId = "osun-lga";
  const dataset = {
    id: "grid3-pending", sourceKey: OSUN_PROVISIONAL_SCOPE.sourceKey,
    sourceVersion: OSUN_PROVISIONAL_SCOPE.sourceVersion, verificationStatus: "PENDING",
    license: "CC BY 4.0", attribution: "GRID3 Nigeria",
    retrievedAt: new Date("2026-11-01T00:00:00.000Z"),
    manifest: { files: {
      states: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[0] },
      lgas: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[1] },
    } },
  };
  const geometrySha256 = (await import("node:crypto")).createHash("sha256")
    .update(JSON.stringify(square)).digest("hex");
  // The importer's stable JSON hash sorts object keys; this fixture's geometry
  // has stable insertion order and therefore the same serialized representation.
  const features = [
    { id: "osun-state-feature", datasetId: dataset.id, level: "STATE",
      sourceFeatureId: stateRow.source_feature_id, sourceCode: "OS", geometry: worldBoundary,
      geometrySha256: (await import("node:crypto")).createHash("sha256").update(JSON.stringify(worldBoundary)).digest("hex"),
      validationStatus: "STRUCTURE_VALIDATED" },
    ...lgaRows.map((row, index) => ({
      id: `osun-lga-${index}`, datasetId: dataset.id, level: "LGA",
      sourceFeatureId: row.source_feature_id, sourceCode: row.source_code, parentSourceCode: "OS",
      geometry: worldBoundary,
      geometrySha256: (await import("node:crypto")).createHash("sha256").update(JSON.stringify(worldBoundary)).digest("hex"),
      validationStatus: "STRUCTURE_VALIDATED",
    })),
  ];
  const canonicalStates = [{
    id: stateId, countryId: "country-1", code: "NG-OS", name: "Osun", country: { code: "NG" },
    lgas: lgaRows.map((row, index) => ({ id: index === 0 ? lgaId : `lga-${index}`, stateId, code: row.canonical_code, name: row.canonical_name })),
  }];
  const f = fixture({
    zoneActive: false, zoneStateId: stateId, lgaId, verifiedDataset: false,
    provisionalDataset: dataset, provisionalFeatures: features, canonicalStatesOverride: canonicalStates,
  });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].canonicalBoundaryScope.status, "PROVISIONAL_OPERATIONAL");
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].canonicalBoundaryScope.stateCode, "NG-OS");
});

test("Osun provisional scope does not authorize parcel-zone activation in another State", async () => {
  const artifacts = await loadOsunProvisionalCrosswalkArtifacts();
  const stateRow = artifacts.rows.find(row => row.level === "STATE" && row.source_code === "OS");
  const lgaRows = artifacts.rows.filter(row => row.level === "LGA" && row.source_parent_state_code === "OS");
  const stateId = "osun-state";
  const dataset = {
    id: "grid3-pending", sourceKey: OSUN_PROVISIONAL_SCOPE.sourceKey,
    sourceVersion: OSUN_PROVISIONAL_SCOPE.sourceVersion, verificationStatus: "PENDING",
    license: "CC BY 4.0", attribution: "GRID3 Nigeria",
    retrievedAt: new Date("2026-11-01T00:00:00.000Z"),
    manifest: { files: {
      states: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[0] },
      lgas: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[1] },
    } },
  };
  const { createHash } = await import("node:crypto");
  const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
  const features = [
    { id: "osun-state-feature", datasetId: dataset.id, level: "STATE", sourceFeatureId: stateRow.source_feature_id, sourceCode: "OS", geometry: worldBoundary, geometrySha256: createHash("sha256").update(stable(worldBoundary)).digest("hex"), validationStatus: "STRUCTURE_VALIDATED" },
    ...lgaRows.map((row, index) => ({ id: `osun-lga-${index}`, datasetId: dataset.id, level: "LGA", sourceFeatureId: row.source_feature_id, sourceCode: row.source_code, parentSourceCode: "OS", geometry: worldBoundary, geometrySha256: createHash("sha256").update(stable(worldBoundary)).digest("hex"), validationStatus: "STRUCTURE_VALIDATED" })),
  ];
  const canonicalStates = [{ id: stateId, countryId: "country-1", code: "NG-OS", name: "Osun", country: { code: "NG" }, lgas: lgaRows.map((row, index) => ({ id: `lga-${index}`, stateId, code: row.canonical_code, name: row.canonical_name })) }];
  const f = fixture({
    zoneActive: false, zoneStateId: "other-state", lgaId: "other-lga", verifiedDataset: false,
    provisionalDataset: dataset, provisionalFeatures: features, canonicalStatesOverride: canonicalStates,
  });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), {
    code: "ADMIN_BOUNDARY_VERIFICATION_REQUIRED", statusCode: 409,
  });
  assert.equal(f.updateCalls, 0);
});

test("service-zone mutations use an explicit bounded transaction timeout", async () => {
  const f = fixture();
  await f.service.update("zone-1", { boundaryGeoJson: square }, "admin-1");
  assert.deepEqual(f.transactionOptions, {
    isolationLevel: "Serializable",
    maxWait: 5_000,
    timeout: 15_000,
  });
});

test("service zone cannot be deactivated while active hubs remain", async () => {
  const f = fixture({ activeHubs: 2 });
  await assert.rejects(f.service.setActive("zone-1", false, "admin-1"), {
    code: "ACTIVE_HUBS_EXIST", statusCode: 409,
  });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("activation rejects a missing boundary before changing zone status", async () => {
  const f = fixture({ zoneActive: false, boundaryGeoJson: null });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "BOUNDARY_MISSING", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("activation rejects a zone with no enabled service types", async () => {
  const f = fixture({ zoneActive: false, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: false }] });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "SERVICE_AVAILABILITY_REQUIRED", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("activation rejects enabled service availability outside its effective window", async () => {
  const f = fixture({ zoneActive: false, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: new Date("2026-11-01T00:00:00.000Z"), endsAt: null }] });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "SERVICE_AVAILABILITY_INACTIVE", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
});

test("parcel LGA activation fails closed when canonical geography changed after attestation", async () => {
  const f = fixture({ zoneActive: false, lgaId: "lga-1", canonicalSnapshotDigest: "0".repeat(64) });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), {
    code: "CANONICAL_GEOGRAPHY_SNAPSHOT_STALE", statusCode: 409,
  });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("parcel zone activation does not require a corridor tariff", async () => {
  const f = fixture({ zoneActive: false, pricingRules: [] });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.equal(f.auditEvents.length, 1);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].pricingConfigured, null);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].corridorTariffRequiredForActivation, false);
});

test("non-parcel service activation still requires effective PricingRule coverage", async () => {
  const f = fixture({
    zoneActive: false,
    availability: [{ id: "availability-1", serviceType: "PASSENGER_RIDE", isEnabled: true, startsAt: null, endsAt: null }],
    pricingRules: [],
  });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "PRICING_UNAVAILABLE", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("activation rejects overlap with an active zone offering the same service", async () => {
  const f = fixture({
    zoneActive: false,
    overlappingZones: [{
      id: "zone-2", code: "ZONE2", boundaryGeoJson: overlappingSquare,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
    }],
  });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "ACTIVE_ZONE_BOUNDARY_OVERLAP", statusCode: 409 });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("parcel activation permits a contained LGA zone inside a same-State state-wide zone", async () => {
  const outer = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
  const inner = { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] };
  const f = fixture({ zoneActive: false, lgaId: "lga-1", boundaryGeoJson: inner,
    overlappingZones: [{ id: "state-wide", stateId: "state-1", lgaId: null, code: "STATE", boundaryGeoJson: outer,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }] }] });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].overlapPolicy, "LGA_SPECIFIC_OVERRIDES_STATE_WIDE");
});
test("parcel activation rejects an LGA zone that protrudes outside its state-wide fallback", async () => {
  const outer = { type: "Polygon", coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]] };
  const outside = { type: "Polygon", coordinates: [[[3.5, 6.5], [4.5, 6.5], [4.5, 7.5], [3.5, 7.5], [3.5, 6.5]]] };
  const f = fixture({ zoneActive: false, lgaId: "lga-1", boundaryGeoJson: outside,
    overlappingZones: [{ id: "state-wide", stateId: "state-1", lgaId: null, code: "STATE", boundaryGeoJson: outer,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }] }] });
  await assert.rejects(f.service.setActive("zone-1", true, "admin-1"), { code: "ACTIVE_ZONE_BOUNDARY_OVERLAP", statusCode: 409 });
});
test("activation refuses to overlap a legacy active LGA zone outside its canonical boundary", async () => {
  const f = fixture({
    zoneActive: false,
    lgaId: null,
    boundaryGeoJson: square,
    canonicalLgaBoundary: { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] },
    overlappingZones: [{
      id: "legacy-lga-zone", stateId: "state-1", lgaId: "lga-1", code: "LEGACY-LGA",
      boundaryGeoJson: square,
      state: { isActive: true, country: { isActive: true } },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
    }],
  });
  await assert.rejects(
    f.service.setActive("zone-1", true, "admin-1"),
    { code: "ACTIVE_ZONE_CANONICAL_LGA_INVALID", statusCode: 409 },
  );
  assert.equal(f.updateCalls, 0);
});

test("activation fails closed when verified canonical administrative boundaries are unavailable", async () => {
  const f = fixture({ zoneActive: false, lgaId: "lga-1", verifiedDataset: false });
  await assert.rejects(
    f.service.setActive("zone-1", true, "admin-1"),
    { code: "ADMIN_BOUNDARY_VERIFICATION_REQUIRED", statusCode: 409 },
  );
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("state-wide parcel activation rejects a boundary protruding outside its canonical State", async () => {
  const f = fixture({
    zoneActive: false,
    lgaId: null,
    boundaryGeoJson: square,
    canonicalStateBoundary: { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] },
  });
  await assert.rejects(
    f.service.setActive("zone-1", true, "admin-1"),
    { code: "SERVICE_ZONE_STATE_BOUNDARY_OUTSIDE_CANONICAL", statusCode: 409 },
  );
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("activation rejects an LGA parcel zone that crosses its canonical administrative LGA boundary", async () => {
  const f = fixture({
    zoneActive: false,
    lgaId: "lga-1",
    boundaryGeoJson: square,
    canonicalLgaBoundary: { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] },
  });
  await assert.rejects(
    f.service.setActive("zone-1", true, "admin-1"),
    { code: "SERVICE_ZONE_LGA_BOUNDARY_OUTSIDE_CANONICAL", statusCode: 409 },
  );
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});

test("successful activation records the service-specific readiness snapshot", async () => {
  const f = fixture({ zoneActive: false });
  const result = await f.service.setActive("zone-1", true, "admin-1");
  assert.equal(result.isActive, true);
  assert.equal(f.auditEvents.length, 1);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].serviceType, "PARCEL_DELIVERY");
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].pricingConfigured, null);
  assert.equal(f.auditEvents[0].metadata.activationReadiness[0].corridorTariffRequiredForActivation, false);
});

test("availability can be configured before a zone is activated", async () => {
  const f = fixture({ zoneActive: false, availability: [] });
  const result = await f.service.setAvailability("zone-1", {
    serviceType: "PARCEL_DELIVERY", isEnabled: true,
  }, "admin-1");
  assert.equal(result.isEnabled, true);
  assert.equal(f.auditEvents.length, 1);
});

test("parcel delivery cannot be disabled while active hubs remain", async () => {
  const f = fixture({ activeHubs: 1 });
  await assert.rejects(f.service.setAvailability("zone-1", {
    serviceType: "PARCEL_DELIVERY", isEnabled: false,
  }, "admin-1"), { code: "ACTIVE_HUBS_EXIST", statusCode: 409 });
  assert.equal(f.upsertedAvailability, null);
  assert.equal(f.auditEvents.length, 0);
});

test("parcel delivery cannot be scheduled outside its effective window while active hubs remain", async () => {
  const f = fixture({ activeHubs: 1 });
  await assert.rejects(f.service.setAvailability("zone-1", {
    serviceType: "PARCEL_DELIVERY", isEnabled: true,
    startsAt: new Date("2026-11-01T00:00:00.000Z"),
  }, "admin-1"), { code: "ACTIVE_HUBS_EXIST", statusCode: 409 });
  assert.equal(f.upsertedAvailability, null);
});

test("service zone LGA cannot change while active hubs remain", async () => {
  const f = fixture({ activeHubs: 1, lgaId: "lga-1" });
  await assert.rejects(f.service.update("zone-1", { lgaId: "lga-2" }, "admin-1"), {
    code: "ACTIVE_HUBS_EXIST", statusCode: 409,
  });
  assert.equal(f.updateCalls, 0);
});

test("active hubs may remain when parcel availability is updated without closing its current window", async () => {
  const f = fixture({ activeHubs: 1 });
  const result = await f.service.setAvailability("zone-1", {
    serviceType: "PARCEL_DELIVERY", isEnabled: true,
    endsAt: new Date("2026-11-30T23:59:59.000Z"), config: { maxDailyBookings: 40 },
  }, "admin-1");
  assert.equal(result.isEnabled, true);
  assert.equal(f.auditEvents.length, 1);
  assert.equal(f.auditEvents[0].action, "SERVICE_ZONE_AVAILABILITY_UPDATED");
  assert.equal(f.auditEvents[0].metadata.configChanged, true);
  assert.equal(Object.hasOwn(f.auditEvents[0].after, "config"), false);
});

test("enabling a service on an already active zone is also readiness-gated", async () => {
  const f = fixture({ availability: [] , pricingRules: [] });
  await assert.rejects(f.service.setAvailability("zone-1", {
    serviceType: "PASSENGER_RIDE", isEnabled: true,
  }, "admin-1"), { code: "PRICING_UNAVAILABLE", statusCode: 409 });
  assert.equal(f.upsertedAvailability, null);
  assert.equal(f.auditEvents.length, 0);
});

test("service zone creation cannot bypass the readiness-checked activation action", async () => {
  const f = fixture({ zoneActive: false });
  await assert.rejects(f.service.create({
    stateId: "state-1", code: "NEWZONE", name: "New Zone", isActive: true,
  }, "admin-1"), {
    code: "SERVICE_ZONE_ACTIVATION_REQUIRED",
    statusCode: 409,
  });
  assert.equal(f.updateCalls, 0);
  assert.equal(f.auditEvents.length, 0);
});


test("admin route pricing options expose valid inactive zones for draft setup only", async () => {
  const prismaClient = {
    serviceZone: {
      findMany: async () => [{
        id: "zone-1",
        code: "ZONE1",
        name: "Central Zone",
        isActive: false,
        boundaryGeoJson: square,
        state: { id: "state-1", code: "NG-LA", name: "Lagos", isActive: true, country: { isActive: true } },
        availability: [],
      }],
    },
  };
  const service = createServiceZonesAdminService({ prismaClient, clock: () => now });
  const [zone] = await service.listRoutePricingOptions();
  assert.equal(zone.draftEligible, true);
  assert.equal(zone.routeAvailabilityEligible, false);
  assert.equal(zone.boundary.status, "VALID");
  assert.equal(zone.canonicalAdministrativeContainment.status, "NOT_ASSESSED");
  assert.equal(zone.draftEligible, true);
  assert.equal(zone.routeAvailabilityEligible, false);
  assert.equal(zone.isActive, false);
  assert.equal(zone.parcelAvailabilityEffective, false);
});


test("parcel readiness reports published effective corridor pricing separately from route availability", async () => {
  const canonicalStates = [{
    id: "state-1", countryId: "country-1", code: "NG-XX", name: "Test State",
    country: { code: "NG" },
    lgas: [{ id: "lga-1", stateId: "state-1", code: "LGA-1", name: "Test LGA" }],
  }];
  const digest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const zone = {
    id: "zone-1", stateId: "state-1", lgaId: null, code: "ZONE1", name: "Central Zone",
    isActive: true, boundaryGeoJson: square,
    state: { id: "state-1", code: "NG-XX", name: "Test State", isActive: true, country: { id: "country-1", isActive: true } },
    lga: null,
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
    coverage: [{ id: "coverage-1" }],
    pricingRules: [],
  };
  const route = {
    originServiceZoneId: "zone-1", destinationServiceZoneId: "zone-2",
    parcelCategory: "documents", minWeightGrams: 1, maxWeightGrams: 1000,
  };
  const prismaClient = {
    serviceZone: { findMany: async () => [zone] },
    pricingRule: { findMany: async () => [] },
    platformRouteRate: { findMany: async () => [
      { ...route, id: "effective", status: "ACTIVE", publishedAt: now, effectiveFrom: new Date("2026-10-01T00:00:00.000Z"), effectiveUntil: null },
      { ...route, id: "draft", status: "DRAFT", publishedAt: null, effectiveFrom: new Date("2026-10-01T00:00:00.000Z"), effectiveUntil: null },
      { ...route, id: "expired", status: "ACTIVE", publishedAt: now, effectiveFrom: new Date("2026-09-01T00:00:00.000Z"), effectiveUntil: new Date("2026-10-01T00:00:00.000Z") },
    ] },
    platformRouteAvailability: { findMany: async () => [{
      id: "availability-1", originServiceZoneId: "zone-1", destinationServiceZoneId: "zone-2",
      isEnabled: true, startsAt: null, endsAt: null,
    }] },
    administrativeBoundaryDataset: { findFirst: async () => ({
      id: "verified-dataset", sourceVersion: "grid3-test-v1", verificationStatus: "VERIFIED",
      verifiedAt: now, verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: digest,
    }) },
    administrativeBoundaryFeature: { findMany: async ({ where }) => [
      { id: "state-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-1", geometry: worldBoundary },
      { id: "lga-feature", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-1", parentSourceCode: "STATE-1", geometry: worldBoundary },
    ] },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => [{
      id: "state-map", datasetId: where.datasetId, featureId: "state-feature", stateId: "state-1",
      reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    }] },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => [{
      id: "lga-map", datasetId: where.datasetId, featureId: "lga-feature", stateId: "state-1", lgaId: "lga-1",
      reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    }] },
    state: { findMany: async () => canonicalStates.map(item => ({ ...item, isActive: true })) },
  };
  const service = createServiceZonesAdminService({ prismaClient, clock: () => now });
  const report = await service.listReadiness("PARCEL_DELIVERY");
  assert.equal(report.zones[0].corridorPricing.totalRateRecords, 3);
  assert.equal(report.zones[0].corridorPricing.draftRateRecords, 1);
  assert.equal(report.zones[0].corridorPricing.publishedEffectiveRateRecords, 1);
  assert.equal(report.zones[0].corridorPricing.corridorsWithEffectivePricing, 1);
  assert.equal(report.zones[0].corridorPricing.corridorsWithEffectiveAvailability, 1);
  assert.equal(report.zones[0].corridorPricing.availableCorridorsWithoutEffectivePricing, 0);
  assert.equal(report.summary.corridorsWithEffectivePricing, 1);
  assert.equal(report.zones[0].zoneActivationReady, true);
});
