import test from "node:test";
import assert from "node:assert/strict";
import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint, resolveServiceZoneForAdministrativeLocation } from "../src/modules/geography/service-zone-resolution.js";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";

const exterior = [[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]];
const hole = [[3.4, 6.4], [3.6, 6.4], [3.6, 6.6], [3.4, 6.6], [3.4, 6.4]];
const zone = (id, boundaryGeoJson = { type: "Polygon", coordinates: [exterior] }, geography = {}) => ({ id, boundaryGeoJson, ...geography });

const point = (longitude, latitude) => ({ longitude, latitude });

function repositoryWithTransaction(methods, persist = false) {
  const repository = { ...methods };
  repository.createWithEvent = async (_data, { prepare }) => {
    const prepared = await prepare(repository);
    if (!persist) throw new Error("Unexpected booking persistence in validation test");
    return {
      ...prepared.data,
      parcelPackages: prepared.packages,
      id: "booking-geo-assertions",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  };
  return repository;
}

function administrativeSnapshot() {
  const dataset = {
    id: "verified-grid3-dataset",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "grid3-test-v1",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "a".repeat(64),
    verificationCanonicalSnapshotDigest: "fbab0ff3a8faa1357bf1055fec066a092309172fbc2fd7fa4bf3df4c072c1d82",
    verifiedAt: new Date("2026-11-01T00:00:00.000Z"),
  };
  const canonicalStates = [
    {
      id: "state-a", countryId: "country-ng", code: "NG-LA", name: "Lagos",
      isActive: true, country: { code: "NG" },
      lgas: [{ id: "lga-a", stateId: "state-a", code: "IKEJA", name: "Ikeja" }],
    },
    {
      id: "state-b", countryId: "country-ng", code: "NG-OG", name: "Ogun",
      isActive: true, country: { code: "NG" },
      lgas: [{ id: "lga-b", stateId: "state-b", code: "ABEOKUTA", name: "Abeokuta" }],
    },
  ];
  const canonicalSnapshotKey = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
  const polygon = (west, south, east, north) => ({
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  });
  const features = [
    { id: "state-feature-a", datasetId: dataset.id, level: "STATE", sourceCode: "SA", geometry: polygon(3, 6, 4, 7) },
    { id: "lga-feature-a", datasetId: dataset.id, level: "LGA", sourceCode: "LA", parentSourceCode: "SA", geometry: polygon(3, 6, 4, 7) },
    { id: "state-feature-b", datasetId: dataset.id, level: "STATE", sourceCode: "SB", geometry: polygon(5, 6, 6, 7) },
    { id: "lga-feature-b", datasetId: dataset.id, level: "LGA", sourceCode: "LB", parentSourceCode: "SB", geometry: polygon(5, 6, 6, 7) },
  ];
  const stateMappings = [
    { id: "state-map-a", datasetId: dataset.id, featureId: "state-feature-a", stateId: "state-a", reviewStatus: "APPROVED", canonicalSnapshotKey },
    { id: "state-map-b", datasetId: dataset.id, featureId: "state-feature-b", stateId: "state-b", reviewStatus: "APPROVED", canonicalSnapshotKey },
  ];
  const lgaMappings = [
    { id: "lga-map-a", datasetId: dataset.id, featureId: "lga-feature-a", stateId: "state-a", lgaId: "lga-a", reviewStatus: "APPROVED", canonicalSnapshotKey },
    { id: "lga-map-b", datasetId: dataset.id, featureId: "lga-feature-b", stateId: "state-b", lgaId: "lga-b", reviewStatus: "APPROVED", canonicalSnapshotKey },
  ];
  return { dataset, features, stateMappings, lgaMappings, canonicalStates };
}


test("resolves a point inside a Polygon and treats its exterior edge as inclusive", () => {
  const prepared = prepareServiceZoneBoundaries([zone("zone-a")]);
  assert.equal(resolveServiceZoneForPoint(prepared, point(3.5, 6.5)).status, "resolved");
  const edge = resolveServiceZoneForPoint(prepared, point(3, 6.5));
  assert.equal(edge.status, "resolved");
  assert.equal(edge.classification, "boundary");
});

test("excludes Polygon holes, including their boundary", () => {
  const prepared = prepareServiceZoneBoundaries([zone("zone-a", { type: "Polygon", coordinates: [exterior, hole] })]);
  assert.equal(resolveServiceZoneForPoint(prepared, point(3.5, 6.5)).status, "not-found");
  assert.equal(resolveServiceZoneForPoint(prepared, point(3.4, 6.5)).status, "not-found");
});

test("resolves MultiPolygon components and skips zones without a boundary", () => {
  const multi = { type: "MultiPolygon", coordinates: [[exterior], [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]]] };
  const prepared = prepareServiceZoneBoundaries([zone("zone-null", null), zone("zone-multi", multi)]);
  assert.equal(resolveServiceZoneForPoint(prepared, point(5.5, 6.5)).zone.id, "zone-multi");
  assert.equal(resolveServiceZoneForPoint(prepared, point(8, 8)).status, "not-found");
});

test("LGA-specific zone takes precedence over a containing state-wide zone", () => {
  const inner = { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] };
  const prepared = prepareServiceZoneBoundaries([
    zone("state-wide", undefined, { state: { id: "state-a" }, lga: null }),
    zone("lga-specific", inner, { state: { id: "state-a" }, lga: { id: "lga-a" } }),
  ]);
  const result = resolveServiceZoneForPoint(prepared, point(3.5, 6.5));
  assert.equal(result.status, "resolved"); assert.equal(result.zone.id, "lga-specific");
  assert.equal(result.resolution, "LGA_SPECIFIC"); assert.deepEqual(result.supersededZoneIds, ["state-wide"]);
});
test("state-wide zone is fallback outside LGA-specific coverage", () => {
  const inner = { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] };
  const prepared = prepareServiceZoneBoundaries([
    zone("state-wide", undefined, { state: { id: "state-a" }, lga: null }),
    zone("lga-specific", inner, { state: { id: "state-a" }, lga: { id: "lga-a" } }),
  ]);
  const result = resolveServiceZoneForPoint(prepared, point(3.1, 6.5));
  assert.equal(result.status, "resolved"); assert.equal(result.zone.id, "state-wide");
  assert.equal(result.resolution, "STATE_WIDE");
});
test("same-level and cross-State overlaps remain ambiguous", () => {
  const same = prepareServiceZoneBoundaries([
    zone("lga-a", undefined, { state: { id: "state-a" }, lga: { id: "lga-a" } }),
    zone("lga-b", undefined, { state: { id: "state-a" }, lga: { id: "lga-b" } }),
  ]);
  assert.equal(resolveServiceZoneForPoint(same, point(3.5, 6.5)).status, "ambiguous");
  const cross = prepareServiceZoneBoundaries([
    zone("state-a", undefined, { state: { id: "state-a" }, lga: null }),
    zone("state-b", undefined, { state: { id: "state-b" }, lga: null }),
  ]);
  assert.equal(resolveServiceZoneForPoint(cross, point(3.5, 6.5)).status, "ambiguous");
});
test("fails closed when multiple active zones contain or touch the coordinate", () => {
  const prepared = prepareServiceZoneBoundaries([zone("zone-a"), zone("zone-b")]);
  const result = resolveServiceZoneForPoint(prepared, point(3.5, 6.5));
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.zoneIds, ["zone-a", "zone-b"]);
});

test("fails closed when an active service zone has an invalid stored boundary", () => {
  const prepared = prepareServiceZoneBoundaries([zone("zone-bad", { type: "Polygon", coordinates: [] })]);
  assert.equal(prepared.status, "invalid-boundary");
  assert.equal(prepared.zoneId, "zone-bad");
});

test("parcel booking persists server-resolved zone IDs and uses the resolved pickup zone for pricing", async () => {
  const zones = [
    { ...zone("pickup-zone"), state: { id: "state-a", code: "NG-LA", name: "Lagos" }, lga: { id: "lga-a", code: "IKEJA", name: "Ikeja" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
    { ...zone("destination-zone", { type: "Polygon", coordinates: [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]] }), state: { id: "state-b", code: "NG-OG", name: "Ogun" }, lga: { id: "lga-b" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
  ];
  let saved;
  let pricedZone;
  const repository = {
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => zones,
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    findApplicablePricingRules: async zoneId => {
      pricedZone = zoneId;
      return [{ id: "pricing-1", serviceZoneId: zoneId, currency: "NGN", fixedConnectionFeeMinor: 100n, minimumDriverFareMinor: 200n, version: 1 }];
    },
    createWithEvent: async (_data, options) => {
      const prepared = await options.prepare(repository);
      saved = prepared.data;
      return { ...prepared.data, parcelPackages: prepared.packages, id: "booking-1", createdAt: new Date(), updatedAt: new Date() };
    },
  };
  const service = createParcelBookingsService({
    clock: () => new Date("2026-11-09T12:00:00.000Z"),
    repository,
  });
  const result = await service.createDraft({
    senderId: "sender-1", idempotencyKey: "booking-create-geo03",
    input: {
      pickupAddress: "Ikeja, Lagos", pickup: { latitude: 6.5, longitude: 3.5 },
      destinationAddress: "Ogun", destination: { latitude: 6.5, longitude: 5.5 },
      recipientName: "Recipient", recipientPhone: "+2348000000000", parcelCategory: "documents", parcelSize: "small",
    },
  });
  assert.equal(saved.pickupServiceZoneId, "pickup-zone");
  assert.equal(saved.destinationServiceZoneId, "destination-zone");
  assert.equal(pricedZone, "pickup-zone");
  assert.equal(result.booking.pickupServiceZoneId, "pickup-zone");
});

test("parcel booking rejects a client zone hint that conflicts with coordinate resolution", async () => {
  const repository = repositoryWithTransaction({
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => [{
      ...zone("authoritative-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    findApplicablePricingRules: async () => [],
  });
  const service = createParcelBookingsService({ repository });
  await assert.rejects(() => service.createDraft({
    senderId: "sender-1", idempotencyKey: "booking-create-geo04",
    input: {
      pickupServiceZoneId: "forged-zone",
      pickupAddress: "Test address", pickup: { latitude: 6.5, longitude: 3.5 },
      destinationAddress: "Test address", destination: { latitude: 6.5, longitude: 3.5 },
      recipientName: "Recipient", recipientPhone: "+2348000000000", parcelCategory: "documents", parcelSize: "small",
    },
  }), error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH");
});


test("sender State and LGA assertions must match coordinate-resolved geography", async () => {
  const zones = [
    { ...zone("pickup-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
    { ...zone("destination-zone", { type: "Polygon", coordinates: [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]] }), state: { id: "state-b" }, lga: { id: "lga-b" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
  ];
  const lookups = [];
  const repository = repositoryWithTransaction({
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => zones,
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    findActiveLgaInState: async assertion => {
      lookups.push(assertion);
      return { id: assertion.lgaId, stateId: assertion.stateId };
    },
    findApplicablePricingRules: async () => [],
  }, true);
  const service = createParcelBookingsService({ repository });
  const input = {
    pickupStateId: "state-a", pickupLgaId: "lga-a",
    destinationStateId: "state-b", destinationLgaId: "lga-b",
    pickupAddress: "Ikeja, Lagos", pickup: { latitude: 6.5, longitude: 3.5 },
    destinationAddress: "Ogun", destination: { latitude: 6.5, longitude: 5.5 },
    recipientName: "Recipient", recipientPhone: "+2348000000000", parcelCategory: "documents", parcelSize: "small",
  };
  const result = await service.createDraft({ senderId: "sender-1", idempotencyKey: "booking-create-geography", input });
  assert.equal(lookups.length, 2);
  assert.equal(result.booking.pickupServiceZoneId, "pickup-zone");
});

test("customer-selected State/LGA identity must exist as an active canonical pair", async () => {
  const repository = repositoryWithTransaction({
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => [{ ...zone("resolved-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    findActiveLgaInState: async assertion => assertion.stateId === "state-a" && assertion.lgaId === "lga-a"
      ? ({ id: assertion.lgaId, stateId: assertion.stateId }) : null,
    findApplicablePricingRules: async () => [],
  });
  const service = createParcelBookingsService({ repository });
  const makeInput = (stateId, lgaId) => ({
    pickupStateId: stateId, pickupLgaId: lgaId, destinationStateId: stateId, destinationLgaId: lgaId,
    pickupAddress: "Test address", pickup: { latitude: 6.5, longitude: 3.5 },
    destinationAddress: "Test address", destination: { latitude: 6.5, longitude: 3.5 },
    recipientName: "Recipient", recipientPhone: "+2348000000000", parcelCategory: "documents", parcelSize: "small",
  });
  await assert.rejects(() => service.createDraft({ senderId: "sender-1", idempotencyKey: "booking-state-mismatch", input: makeInput("state-forged", "lga-a") }), error => error.code === "VALIDATION_ERROR");
  await assert.rejects(() => service.createDraft({ senderId: "sender-1", idempotencyKey: "booking-lga-mismatch", input: makeInput("state-a", "lga-other") }), error => error.code === "VALIDATION_ERROR");
});

test("legacy LGA-specific zone fields do not constrain State-level service-zone resolution", () => {
  const result = resolveServiceZoneForAdministrativeLocation([
    { id: "legacy-zone", state: { id: "state-a" }, lga: { id: "lga-a" }, lgaId: "lga-a" },
  ], { stateId: "state-a", lgaId: "lga-a" });
  assert.equal(result.status, "resolved");
  assert.equal(result.zone.id, "legacy-zone");
});

test("sender LGA must be an active Nigerian LGA belonging to the submitted State", async () => {
  const repository = repositoryWithTransaction({
    findByIdempotencyKey: async () => null,
    findServiceableParcelZones: async () => [{ ...zone("resolved-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
    findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    findActiveLgaInState: async () => null,
    findApplicablePricingRules: async () => [],
  });
  const service = createParcelBookingsService({ repository });
  const input = {
    pickupStateId: "state-a", pickupLgaId: "lga-invalid",
    destinationStateId: "state-a", destinationLgaId: "lga-invalid",
    pickupAddress: "Test address", pickup: { latitude: 6.5, longitude: 3.5 },
    destinationAddress: "Test address", destination: { latitude: 6.5, longitude: 3.5 },
    recipientName: "Recipient", recipientPhone: "+2348000000000", parcelCategory: "documents", parcelSize: "small",
  };
  await assert.rejects(() => service.createDraft({ senderId: "sender-1", idempotencyKey: "booking-invalid-lga", input }), error => error.code === "VALIDATION_ERROR");
});


test("address assessment reuses verified administrative and active service-zone resolution without creating a booking", async () => {
  const zones = [
    { ...zone("pickup-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
    { ...zone("destination-zone", { type: "Polygon", coordinates: [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]] }), state: { id: "state-b" }, lga: { id: "lga-b" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
  ];
  const service = createParcelBookingsService({
    clock: () => new Date("2026-11-24T12:00:00.000Z"),
    repository: {
      findServiceableParcelZones: async () => zones,
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
      findActiveLgaInState: async ({ stateId, lgaId }) => ({ id: lgaId, stateId }),
      createWithEvent: async () => { throw new Error("Assessment must not create a booking"); },
      findApplicablePricingRules: async () => { throw new Error("Assessment must not evaluate pricing"); },
    },
  });

  const result = await service.assessLocations({
    input: {
      pickup: point(3.5, 6.5),
      destination: point(5.5, 6.5),
      pickupStateId: "state-a",
      pickupLgaId: "lga-a",
      destinationStateId: "state-b",
      destinationLgaId: "lga-b",
    },
  });

  assert.deepEqual(result, {
    assessmentOnly: true,
    endpointsCovered: true,
    assessedAt: "2026-11-24T12:00:00.000Z",
    geographyMode: "CANONICAL_DIRECTORY",
    resolutionMethod: "CUSTOMER_CONFIRMED",
    crosswalkSha256: null,
    pickup: { stateId: "state-a", lgaId: "lga-a", serviceZoneId: "pickup-zone" },
    destination: { stateId: "state-b", lgaId: "lga-b", serviceZoneId: "destination-zone" },
  });
});

test("address assessment uses explicit LGA service membership regardless of custom polygon extent", async () => {
  const service = createParcelBookingsService({
    repository: {
      findServiceableParcelZones: async () => [{
        ...zone("pickup-zone", { type: "Polygon", coordinates: [[[3.2, 6.2], [3.8, 6.2], [3.8, 6.8], [3.2, 6.8], [3.2, 6.2]]] }),
        state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
      }],
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => administrativeSnapshot(),
    },
  });

  const result = await service.assessLocations({
    input: { pickup: point(3.5, 6.5), destination: point(3.9, 6.9) },
  });
  assert.equal(result.pickup.serviceZoneId, "pickup-zone");
  assert.equal(result.destination.serviceZoneId, "pickup-zone");
});

test("address assessment trusts validated canonical selections rather than re-inferring identity from coordinates", async () => {
  const service = createParcelBookingsService({
    repository: {
      findServiceableParcelZones: async () => [
        { ...zone("pickup-zone"), state: { id: "state-a" }, lga: { id: "lga-a" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
        { ...zone("destination-zone", { type: "Polygon", coordinates: [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]] }), state: { id: "state-b" }, lga: { id: "lga-b" }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] },
      ],
      findActiveLgaInState: async ({ stateId, lgaId }) => ({ id: lgaId, stateId }),
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => {
        throw new Error("Canonical selections must not trigger spatial inference.");
      },
    },
  });

  const result = await service.assessLocations({
    input: {
      pickup: point(3.5, 6.5),
      destination: point(5.5, 6.5),
      pickupStateId: "state-b",
      pickupLgaId: "lga-b",
      destinationStateId: "state-b",
      destinationLgaId: "lga-b",
    },
  });

  assert.equal(result.pickup.stateId, "state-b");
  assert.equal(result.pickup.lgaId, "lga-b");
  assert.equal(result.pickup.serviceZoneId, "destination-zone");
  assert.equal(result.destination.serviceZoneId, "destination-zone");
  assert.equal(result.resolutionMethod, "CUSTOMER_CONFIRMED");
});

test("address assessment fails closed when verified Nigerian boundary data is unavailable", async () => {
  const service = createParcelBookingsService({
    repository: {
      findServiceableParcelZones: async () => [
        zone("pickup-zone"),
        zone("destination-zone", { type: "Polygon", coordinates: [[[5, 6], [6, 6], [6, 7], [5, 7], [5, 6]]] }),
      ],
      findVerifiedNigeriaAdministrativeBoundarySnapshot: async () => null,
    },
  });

  await assert.rejects(
    () => service.assessLocations({
      input: { pickup: point(3.5, 6.5), destination: point(5.5, 6.5) },
    }),
    error => error.code === "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
  );
});


test("canonical LGA eligibility excludes unrelated selected-LGA zones before polygon ambiguity checks", () => {
  const selected = zone("selected-lga-zone", undefined, {
    state: { id: "state-a" },
    coverageScope: "SELECTED_LGAS",
    lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a" }],
    lga: null,
  });
  const fallback = zone("state-wide-fallback", undefined, {
    state: { id: "state-a" }, coverageScope: "STATE_WIDE", lga: null,
  });
  const prepared = prepareServiceZoneBoundaries([selected, fallback]);

  const lgaA = resolveServiceZoneForPoint(prepared, point(3.5, 6.5), {
    stateId: "state-a", lgaId: "lga-a",
  });
  assert.equal(lgaA.status, "resolved");
  assert.equal(lgaA.zone.id, "selected-lga-zone");
  assert.deepEqual(lgaA.supersededZoneIds, ["state-wide-fallback"]);

  const lgaB = resolveServiceZoneForPoint(prepared, point(3.5, 6.5), {
    stateId: "state-a", lgaId: "lga-b",
  });
  assert.equal(lgaB.status, "resolved");
  assert.equal(lgaB.zone.id, "state-wide-fallback");
});

test("same-level selected-LGA overlaps remain ambiguous after canonical eligibility filtering", () => {
  const prepared = prepareServiceZoneBoundaries([
    zone("selected-a", undefined, {
      state: { id: "state-a" }, coverageScope: "SELECTED_LGAS",
      lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a" }], lga: null,
    }),
    zone("selected-b", undefined, {
      state: { id: "state-a" }, coverageScope: "SELECTED_LGAS",
      lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a" }], lga: null,
    }),
  ]);
  const result = resolveServiceZoneForPoint(prepared, point(3.5, 6.5), {
    stateId: "state-a", lgaId: "lga-a",
  });
  assert.equal(result.status, "ambiguous");
});

test("State-region activation alone does not make any LGA serviceable", () => {
  const zones = [{ id: "osun-zone", stateId: "state-osun", state: { id: "state-osun" }, isActive: true }];
  const ife = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "ife-central" }, null, "PARCEL_DELIVERY");
  const osogbo = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "osogbo" }, null, "PARCEL_DELIVERY");
  assert.equal(ife.status, "not-found");
  assert.equal(osogbo.status, "not-found");
});

test("a selected LGA only receives the exact service activated for that LGA", () => {
  const zones = [{
    id: "osun-zone", stateId: "state-osun", state: { id: "state-osun" }, isActive: true,
    lgaAssociations: [{
      stateId: "state-osun", lgaId: "ife-central",
      serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }],
  }];
  const ifeParcel = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "ife-central" }, null, "PARCEL_DELIVERY");
  const ifeRide = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "ife-central" }, null, "PASSENGER_RIDE");
  const osogboParcel = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "osogbo" }, null, "PARCEL_DELIVERY");
  assert.equal(ifeParcel.status, "resolved");
  assert.equal(ifeParcel.resolution, "LGA_SERVICE");
  assert.equal(ifeRide.status, "not-found");
  assert.equal(osogboParcel.status, "not-found");
});

test("duplicate selected-LGA service configurations are ambiguous", () => {
  const membership = { stateId: "state-osun", lgaId: "ife-central", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] };
  const result = resolveServiceZoneForAdministrativeLocation([
    { id: "zone-a", state: { id: "state-osun" }, lgaAssociations: [membership] },
    { id: "zone-b", state: { id: "state-osun" }, lgaAssociations: [membership] },
  ], { stateId: "state-osun", lgaId: "ife-central" }, null, "PARCEL_DELIVERY");
  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.zoneIds, ["zone-a", "zone-b"]);
});

test("legacy LGA-specific zone remains limited to its own LGA", () => {
  const zones = [{
    id: "legacy-ife", state: { id: "state-osun" }, lgaId: "ife-central",
    coverageScope: "SELECTED_LGAS",
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
  }];
  const ife = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "ife-central" }, null, "PARCEL_DELIVERY");
  const osogbo = resolveServiceZoneForAdministrativeLocation(zones, { stateId: "state-osun", lgaId: "osogbo" }, null, "PARCEL_DELIVERY");
  assert.equal(ife.status, "resolved");
  assert.equal(ife.resolution, "LEGACY_LGA_COMPATIBILITY");
  assert.equal(osogbo.status, "not-found");
});
