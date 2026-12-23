import test from "node:test";
import assert from "node:assert/strict";
import { assessPartnerComparisonLocations } from "../src/modules/customer-transport-partners/partner-comparison-location-assessment.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

function fixture({ zoneStateId = "state-1", administrativeDatasetAvailable = true } = {}) {
  const dataset = {
    id: "dataset-partner",
    sourceVersion: "grid3-partner",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "d".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
  };
  const key = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const zone = {
    id: "parcel-zone",
    code: "ZONE-1",
    name: "Zone 1",
    boundaryGeoJson: polygon(3.6, 4.6, 4.4, 5.4),
    state: { id: zoneStateId, code: "NG-XX", name: "Test State", country: { code: "NG" } },
    lga: { id: "lga-1", code: "LGA-1", name: "Test LGA" },
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
  };
  const calls = {};
  const tx = {
    serviceZone: {
      findMany: async args => {
        calls.serviceZones = args;
        return [zone];
      },
    },
    administrativeBoundaryDataset: {
      findFirst: async args => { calls.dataset = args; return administrativeDatasetAvailable ? dataset : null; },
    },
    administrativeBoundaryFeature: {
      findMany: async () => [
        { id: "state-feature", datasetId: dataset.id, level: "STATE", sourceCode: "01", geometry: polygon(3, 4, 5, 6) },
        { id: "lga-feature", datasetId: dataset.id, level: "LGA", sourceCode: "001", parentSourceCode: "01", geometry: polygon(3.5, 4.5, 4.5, 5.5) },
      ],
    },
    administrativeBoundaryStateMapping: {
      findMany: async () => [{
        id: "state-map", datasetId: dataset.id, featureId: "state-feature",
        stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey: key,
      }],
    },
    administrativeBoundaryLgaMapping: {
      findMany: async () => [{
        id: "lga-map", datasetId: dataset.id, featureId: "lga-feature",
        stateId: "state-1", lgaId: "lga-1", reviewStatus: "APPROVED", canonicalSnapshotKey: key,
      }],
    },
    lGA: {
      findFirst: async ({ where }) => where.id === "lga-1" && where.stateId === "state-1"
        ? { id: "lga-1", stateId: "state-1", name: "Test LGA" }
        : null,
    },
    state: { findMany: async () => [] },
  };
  return {
    tx,
    calls,
    input: {
      pickup: { latitude: 5, longitude: 4 },
      destination: { latitude: 5.1, longitude: 4.1 },
    },
  };
}

test("partner comparison uses the shared parcel assessment and verified Nigeria zones", async () => {
  const data = fixture();
  const result = await assessPartnerComparisonLocations({
    ...data,
    now: new Date("2026-11-26T12:00:00.000Z"),
  });
  assert.equal(result.pickupZone.id, "parcel-zone");
  assert.equal(result.destinationZone.id, "parcel-zone");
  assert.equal(result.pickupAdministrativeLocation.stateId, "state-1");
  assert.equal(data.calls.serviceZones.where.state.country.code, "NG");
  assert.equal(data.calls.serviceZones.select.availability.where.serviceType, "PARCEL_DELIVERY");
  assert.equal(data.calls.serviceZones.select.lgaAssociations.select.serviceAvailabilities.where.serviceType, "PARCEL_DELIVERY");
});

test("partner comparison fails closed when the resolved State conflicts with the service zone", async () => {
  const data = fixture({ zoneStateId: "another-state" });
  await assert.rejects(
    () => assessPartnerComparisonLocations({
      ...data,
      now: new Date("2026-11-26T12:00:00.000Z"),
    }),
    error => error.code === "SERVICE_ZONE_NOT_FOUND",
  );
});

test("partner comparison uses customer-confirmed State/LGA identity without a boundary snapshot", async () => {
  const data = fixture({ administrativeDatasetAvailable: false });
  const result = await assessPartnerComparisonLocations({
    ...data,
    input: {
      ...data.input,
      pickupStateId: "state-1",
      pickupLgaId: "lga-1",
      destinationStateId: "state-1",
      destinationLgaId: "lga-1",
    },
    now: new Date("2026-11-26T12:00:00.000Z"),
  });
  assert.equal(result.pickupZone.id, "parcel-zone");
  assert.equal(result.destinationZone.id, "parcel-zone");
  assert.equal(result.pickupAdministrativeLocation.resolutionMethod, "CUSTOMER_CONFIRMED");
  assert.equal(data.calls.dataset, undefined);
});
