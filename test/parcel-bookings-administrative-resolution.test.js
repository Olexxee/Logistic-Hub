import test from "node:test";
import assert from "node:assert/strict";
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

function baseRepository(snapshot) {
  const repository = {
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => [{
      id: "service-zone",
      // Keep the operational zone wholly inside the canonical LGA (1..9).
      boundaryGeoJson: polygon(2, 2, 8, 8),
      // Operational service-zone ownership must agree with the canonical
      // administrative identity resolved independently from the coordinates.
      state: { id: "canonical-state" },
      lga: { id: "canonical-lga" },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }],
    findActiveLgaInState: async ({ stateId, lgaId }) =>
      stateId === "canonical-state" && lgaId === "canonical-lga"
        ? ({ id: lgaId, stateId }) : null,
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => snapshot,
    findApplicablePricingRules: async () => [],
    createWithEvent: async (_data, options) => {
      await options.prepare(repository);
      throw new Error("Reached createWithEvent");
    },
  };
  return repository;
}

test("booking accepts validated customer State/LGA selections without a verified boundary dataset", async () => {
  const repository = baseRepository(null);
  const service = createParcelBookingsService({ repository });
  await assert.rejects(
    service.createDraft({
      senderId: "customer",
      idempotencyKey: "admin-boundary-test-1",
      input: bookingInput(),
    }),
    error => error.message === "Reached createWithEvent",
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

test("booking rejects a selected LGA that does not belong to the selected canonical State", async () => {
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
    error => error.code === "VALIDATION_ERROR",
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


test("new parcel booking persists canonical pickup and destination State/LGA identities", async () => {
  const repository = baseRepository(verifiedSnapshot());
  repository.createWithEvent = async (_data, options) => {
    const prepared = await options.prepare(repository);
    return {
      ...prepared.data,
      id: "parcel-booking",
      parcelPackages: prepared.packages,
    };
  };
  const service = createParcelBookingsService({ repository });
  const result = await service.createDraft({
    senderId: "customer",
    idempotencyKey: "admin-boundary-persist-1",
    input: bookingInput(),
  });

  assert.equal(result.booking.pickupStateId, "canonical-state");
  assert.equal(result.booking.pickupLgaId, "canonical-lga");
  assert.equal(result.booking.destinationStateId, "canonical-state");
  assert.equal(result.booking.destinationLgaId, "canonical-lga");
});
