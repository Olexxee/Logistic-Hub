import test from "node:test";
import assert from "node:assert/strict";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import { resolveParcelServiceZonesByCoordinates } from "../src/modules/geography/parcel-service-zone-resolution.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

test("quote revalidation resolves canonical LGA before selecting selected-LGA and State-wide zones", async () => {
  const canonicalSnapshotKey = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const stateBoundary = polygon(3, 6, 4, 7);
  const lgaABoundary = polygon(3, 6, 3.5, 7);
  const lgaBBoundary = polygon(3.5, 6, 4, 7);
  const canonicalState = {
    id: "state-1",
    countryId: "country-ng",
    code: "NG-XX",
    name: "Test State",
    isActive: true,
    country: { code: "NG" },
    lgas: [
      { id: "lga-a", stateId: "state-1", code: "LGA-A", name: "LGA A" },
      { id: "lga-b", stateId: "state-1", code: "LGA-B", name: "LGA B" },
    ],
  };
  const dataset = {
    id: "verified-dataset",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "grid3-test",
    verificationStatus: "VERIFIED",
    verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
    verificationReportSha256: "a".repeat(64),
    verificationCanonicalSnapshotDigest: nigeriaCanonicalGeographySnapshotDigest({
      canonicalStates: [canonicalState],
    }),
  };
  const features = [
    { id: "state-feature", datasetId: dataset.id, level: "STATE", sourceCode: "STATE-1", geometry: stateBoundary },
    { id: "lga-feature-a", datasetId: dataset.id, level: "LGA", sourceCode: "LGA-A", parentSourceCode: "STATE-1", geometry: lgaABoundary },
    { id: "lga-feature-b", datasetId: dataset.id, level: "LGA", sourceCode: "LGA-B", parentSourceCode: "STATE-1", geometry: lgaBBoundary },
  ];
  const stateMappings = [{
    id: "state-map", datasetId: dataset.id, featureId: "state-feature",
    stateId: "state-1", reviewStatus: "APPROVED", canonicalSnapshotKey,
  }];
  const lgaMappings = [
    { id: "lga-map-a", datasetId: dataset.id, featureId: "lga-feature-a", stateId: "state-1", lgaId: "lga-a", reviewStatus: "APPROVED", canonicalSnapshotKey },
    { id: "lga-map-b", datasetId: dataset.id, featureId: "lga-feature-b", stateId: "state-1", lgaId: "lga-b", reviewStatus: "APPROVED", canonicalSnapshotKey },
  ];
  const events = [];
  const tx = {
    administrativeBoundaryDataset: {
      findFirst: async () => {
        events.push("administrative-dataset");
        return dataset;
      },
    },
    administrativeBoundaryFeature: { findMany: async () => features },
    administrativeBoundaryStateMapping: { findMany: async () => stateMappings },
    administrativeBoundaryLgaMapping: { findMany: async () => lgaMappings },
    state: {
      findMany: async () => {
        events.push("canonical-states");
        return [canonicalState];
      },
    },
    serviceZone: {
      findMany: async () => {
        events.push("service-zones");
        return [
          {
            id: "state-wide-zone",
            coverageScope: "STATE_WIDE",
            boundaryGeoJson: stateBoundary,
            state: { id: "state-1" },
            lga: null,
            lgaAssociations: [],
          },
          {
            id: "selected-lga-zone",
            coverageScope: "SELECTED_LGAS",
            boundaryGeoJson: lgaABoundary,
            state: { id: "state-1" },
            lga: null,
            lgaAssociations: [{ stateId: "state-1", lgaId: "lga-a" }],
          },
        ];
      },
    },
  };

  const result = await resolveParcelServiceZonesByCoordinates(tx, {
    pickup: { longitude: 3.25, latitude: 6.5 },
    destination: { longitude: 3.75, latitude: 6.5 },
    now: new Date("2026-12-12T12:00:00.000Z"),
  });

  assert.ok(events.indexOf("canonical-states") < events.indexOf("service-zones"));
  assert.equal(result.pickupServiceZoneId, "selected-lga-zone");
  assert.equal(result.destinationServiceZoneId, "state-wide-zone");
  assert.equal(result.administrativeLocationResolution.pickup.lgaId, "lga-a");
  assert.equal(result.administrativeLocationResolution.destination.lgaId, "lga-b");
});
