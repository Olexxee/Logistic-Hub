import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadOsunProvisionalCrosswalkArtifacts, OSUN_PROVISIONAL_SCOPE } from "../src/modules/geography/nigeria-osun-provisional-operational-scope.js";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[
    [west, south], [east, south], [east, north],
    [west, north], [west, south],
  ]],
});

const canonicalStates = [{
  id: "canonical-state",
  countryId: "nigeria",
  code: "NG-TS",
  name: "Test State",
  isActive: true,
  country: { code: "NG" },
  lgas: [{
    id: "canonical-lga",
    stateId: "canonical-state",
    code: "NG-TS-001",
    name: "Test LGA",
  }],
}];

function verifiedSnapshot() {
  const expectedCanonicalSnapshotKey = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
  const dataset = {
    id: "grid3-dataset",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "states-hash-lgas-hash",
    verificationStatus: "VERIFIED",
    verifiedAt: new Date("2026-11-20T12:00:00.000Z"),
    verificationReportSha256: "a".repeat(64),
    verificationCanonicalSnapshotDigest: "5b0080d07e07e4654511634629f9f618549048dc12dfa7b817ce8194be7876b3",
  };
  return {
    dataset,
    features: [
      {
        id: "state-feature", datasetId: dataset.id, level: "STATE",
        sourceFeatureId: "S1", sourceCode: "S1",
        geometry: polygon(0, 0, 10, 10),
      },
      {
        id: "lga-feature", datasetId: dataset.id, level: "LGA",
        sourceFeatureId: "L1", sourceCode: "L1", parentSourceCode: "S1",
        geometry: polygon(1, 1, 9, 9),
      },
    ],
    stateMappings: [{
      id: "state-mapping", datasetId: dataset.id, featureId: "state-feature",
      stateId: "canonical-state", reviewStatus: "APPROVED",
      canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    }],
    lgaMappings: [{
      id: "lga-mapping", datasetId: dataset.id, featureId: "lga-feature",
      stateId: "canonical-state", lgaId: "canonical-lga",
      reviewStatus: "APPROVED", canonicalSnapshotKey: expectedCanonicalSnapshotKey,
    }],
    canonicalStates,
  };
}

function bookingInput() {
  return {
    pickupStateId: "canonical-state",
    pickupLgaId: "canonical-lga",
    destinationStateId: "canonical-state",
    destinationLgaId: "canonical-lga",
    pickupAddress: "Pickup address",
    pickup: { latitude: 5, longitude: 5 },
    destinationAddress: "Destination address",
    destination: { latitude: 6, longitude: 6 },
    recipientName: "Recipient",
    recipientPhone: "08000000000",
    parcelCategory: "other",
    parcelSize: "small",
  };
}

function baseRepository(snapshot, {
  provisionalSnapshot = null,
  serviceableZones = null,
  canonicalLgas = canonicalStates[0].lgas,
} = {}) {
  const repository = {
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => serviceableZones ?? [{
      id: "service-zone",
      // Keep the operational zone wholly inside the canonical LGA (1..9).
      boundaryGeoJson: polygon(2, 2, 8, 8),
      // Operational service-zone ownership must agree with the canonical
      // administrative identity resolved independently from the coordinates.
      state: { id: "canonical-state" },
      lga: { id: "canonical-lga" },
    }],
    findActiveLgaInState: async ({ stateId, lgaId }) => canonicalLgas.find(lga => lga.id === lgaId && lga.stateId === stateId)
      ?? (lgaId === "canonical-lga" && stateId === "canonical-state" ? { id: "canonical-lga", stateId: "canonical-state" } : null),
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => snapshot,
    findOsunProvisionalAdministrativeBoundarySnapshot: async () => provisionalSnapshot,
    findApplicablePricingRules: async () => [],
    createWithEvent: async (_data, options) => {
      await options.prepare(repository);
      throw new Error("Reached createWithEvent");
    },
  };
  return repository;
}

async function osunProvisionalBookingFixture() {
  const artifacts = await loadOsunProvisionalCrosswalkArtifacts();
  const stateRow = artifacts.rows.find(row => row.level === "STATE" && row.source_code === "OS");
  const lgaRows = artifacts.rows.filter(row => row.level === "LGA" && row.source_parent_state_code === "OS");
  const stateId = "canonical-osun";
  const dataset = {
    id: "grid3-osun-pending", sourceKey: OSUN_PROVISIONAL_SCOPE.sourceKey,
    sourceVersion: OSUN_PROVISIONAL_SCOPE.sourceVersion, verificationStatus: "PENDING",
    license: "CC BY 4.0", attribution: "GRID3 Nigeria",
    retrievedAt: new Date("2026-11-01T00:00:00.000Z"),
    manifest: { files: {
      states: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[0] },
      lgas: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[1] },
    } },
  };
  const stable = value => {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  };
  const features = [{
    id: "osun-state-feature", datasetId: dataset.id, level: "STATE",
    sourceFeatureId: stateRow.source_feature_id, sourceCode: "OS", sourceName: stateRow.source_name,
    geometry: polygon(2.9, 5.9, 6.1, 6.2), validationStatus: "STRUCTURE_VALIDATED",
  }];
  const lgas = lgaRows.map((row, index) => {
    const west = 3 + index * 0.1;
    return {
      id: `osun-lga-feature-${index}`, datasetId: dataset.id, level: "LGA",
      sourceFeatureId: row.source_feature_id, sourceCode: row.source_code, sourceName: row.source_name, parentSourceCode: "OS",
      geometry: polygon(west, 6, west + 0.09, 6.1), validationStatus: "STRUCTURE_VALIDATED",
    };
  });
  for (const feature of features.concat(lgas)) {
    feature.geometrySha256 = createHash("sha256").update(stable(feature.geometry)).digest("hex");
  }
  const canonicalLgas = lgaRows.map((row, index) => ({
    id: `osun-lga-${index}`, stateId, code: row.canonical_code, name: row.canonical_name,
  }));
  const canonicalStates = [{
    id: stateId, countryId: "nigeria", code: "NG-OS", name: "Osun",
    country: { code: "NG" }, lgas: canonicalLgas,
  }];
  const serviceableZones = [
    {
      id: "osun-zone-0", boundaryGeoJson: polygon(3.01, 6.01, 3.08, 6.08),
      state: { id: stateId }, lga: { id: canonicalLgas[0].id },
    },
    {
      id: "osun-zone-1", boundaryGeoJson: polygon(3.11, 6.01, 3.18, 6.08),
      state: { id: stateId }, lga: { id: canonicalLgas[1].id },
    },
  ];
  return {
    provisionalSnapshot: { dataset, features: features.concat(lgas), canonicalStates },
    canonicalLgas,
    serviceableZones,
    firstLga: canonicalLgas[0],
    secondLga: canonicalLgas[1],
  };
}

test("parcel booking accepts Osun provisional coordinate resolution and records its scope", async () => {
  const data = await osunProvisionalBookingFixture();
  const repository = baseRepository(null, data);
  const service = createParcelBookingsService({ repository });
  const input = bookingInput();
  input.pickup = { latitude: 6.05, longitude: 3.04 };
  input.destination = { latitude: 6.05, longitude: 3.14 };
  input.pickupStateId = "canonical-osun";
  input.pickupLgaId = data.firstLga.id;
  input.destinationStateId = "canonical-osun";
  input.destinationLgaId = data.secondLga.id;
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "osun-provisional-booking-1",
      input,
    }),
    error => error.message === "Reached createWithEvent",
  );
});

test("booking refuses selected State/LGA assertions until a verified boundary dataset exists", async () => {
  const repository = baseRepository(null);
  const service = createParcelBookingsService({ repository });
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "admin-boundary-test-1",
      input: bookingInput(),
    }),
    error => error.code === "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
  );
});

test("booking validates coordinates against administrative polygons and matching service-zone identity", async () => {
  const repository = baseRepository(verifiedSnapshot());
  const service = createParcelBookingsService({ repository });
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "admin-boundary-test-2",
      input: bookingInput(),
    }),
    error => error.message === "Reached createWithEvent",
  );
});

test("booking rejects a selected LGA that differs from the verified coordinate result", async () => {
  const repository = baseRepository(verifiedSnapshot());
  const service = createParcelBookingsService({ repository });
  const input = bookingInput();
  input.pickupLgaId = "different-canonical-lga";
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "admin-boundary-test-3",
      input,
    }),
    error => error.code === "SENDER_GEOGRAPHY_MISMATCH",
  );
});

test("booking cannot bypass administrative boundary verification by omitting State/LGA IDs", async () => {
  const repository = baseRepository(null);
  const service = createParcelBookingsService({ repository });
  const input = bookingInput();
  delete input.pickupStateId;
  delete input.pickupLgaId;
  delete input.destinationStateId;
  delete input.destinationLgaId;
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "admin-boundary-test-4",
      input,
    }),
    error => error.code === "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
  );
});
