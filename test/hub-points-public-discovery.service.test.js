import test from "node:test";
import assert from "node:assert/strict";
import { createHubPointsService } from "../src/modules/hub-points/hub-points.service.js";

test("public hub discovery requires explicit parcel actions and eligible partner ownership", async () => {
  let args;
  let locationResolutionCalls = 0;
  const point = {
    id: "hub-1",
    name: "Ikeja Parcel Hub",
    address: "12 Allen Avenue, Ikeja",
    latitude: "6.6000000",
    longitude: "3.3500000",
    openingHours: { MONDAY: [{ opensAt: "08:00", closesAt: "18:00" }] },
    acceptedParcelTypes: ["DOCUMENTS"],
    operatorPhone: "+2348000000000",
    capacityConfig: { maxParcels: 80 },
    publicServices: [{
      acceptsDropOff: true,
      supportsCollection: false,
      customerInstructions: "Use the front desk.",
      publicNotice: null,
    }],
    serviceZone: {
      id: "zone-1",
      code: "IKEJA",
      name: "Ikeja",
      lga: { name: "Ikeja" },
      state: { code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    },
  };
  const service = createHubPointsService({
    prismaClient: {
      hubPoint: { findMany: async input => { args = input; return [point]; } },
      lGA: { findMany: async () => [] },
    },
    geographicIntelligence: {
      resolveCoordinatesBatch: async () => {
        locationResolutionCalls += 1;
        return { status: "UNRESOLVED", code: "ADMIN_BOUNDARY_UNAVAILABLE" };
      },
    },
    clock: () => new Date("2026-11-17T12:00:00.000Z"),
  });

  const result = await service.listDiscoverable({ countryCode: "NG", limit: 20 });

  const publicEligibility = args.where.publicServices.some;
  assert.equal(args.where.status, "ACTIVE");
  assert.equal(publicEligibility.serviceType, "PARCEL_DELIVERY");
  assert.equal(publicEligibility.isDiscoverable, true);
  assert.deepEqual(publicEligibility.OR, [{ acceptsDropOff: true }, { supportsCollection: true }]);
  assert.equal(args.where.AND[0].OR[1].partner.is.status, "ACTIVE");
  assert.equal(args.where.AND[0].OR[1].partner.is.verificationStatus, "VERIFIED");
  assert.equal(args.include.publicServices.where.isDiscoverable, true);
  assert.equal(result.data[0].publicService.acceptsDropOff, true);
  assert.equal(result.data[0].publicService.supportsCollection, false);
  assert.equal(result.data[0].hubLocation.resolutionMethod, "UNRESOLVED");
  assert.equal(result.data[0].serviceZone.lga, "Ikeja");
  assert.equal(locationResolutionCalls, 0);
  assert.equal("operatorPhone" in result.data[0], false);
  assert.equal("capacityConfig" in result.data[0], false);
});


test("nearby discovery ranks and paginates in PostgreSQL with a distance-bound cursor", async () => {
  const point = {
    id: "hub-near",
    name: "Nearby Parcel Hub",
    address: "1 Marina Road, Lagos",
    latitude: "6.5000000",
    longitude: "3.3000000",
    openingHours: null,
    acceptedParcelTypes: ["DOCUMENTS"],
    publicServices: [{
      acceptsDropOff: true,
      supportsCollection: true,
      customerInstructions: null,
      publicNotice: null,
    }],
    serviceZone: {
      id: "zone-1",
      code: "LAGOS",
      name: "Lagos",
      lga: { name: "Lagos Island" },
      state: { code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    },
  };
  let sql;
  let fetchArgs;
  const prismaClient = {
    $queryRaw: async query => {
      sql = query.sql;
      return [{ id: "hub-near", distanceMeters: 1234.4 }, { id: "hub-next", distanceMeters: 2345.6 }];
    },
    hubPoint: {
      findMany: async args => {
        fetchArgs = args;
        return [point];
      },
    },
  };
  const service = createHubPointsService({ prismaClient, clock: () => new Date("2026-11-17T12:00:00.000Z") });
  const result = await service.listDiscoverable({
    countryCode: "NG",
    latitude: 6.5,
    longitude: 3.3,
    radiusMeters: 5000,
    limit: 1,
  });

  assert.match(sql, /ORDER BY "distanceMeters" ASC, hp\.id ASC/);
  assert.match(sql, /LIMIT/);
  assert.match(sql, /"isDiscoverable"/);
  assert.deepEqual(fetchArgs.where.id.in, ["hub-near", "hub-next"]);
  assert.equal(result.data[0].distanceMeters, 1234);
  const cursor = JSON.parse(Buffer.from(result.nextCursor, "base64url").toString("utf8"));
  assert.deepEqual(cursor, {
    v: 1,
    searchKey: JSON.stringify({ latitude: 6.5, longitude: 3.3, radiusMeters: 5000, countryCode: "NG", stateCode: null, serviceZoneId: null, lgaName: null, q: null }),
    distanceMeters: 1234.4,
    id: "hub-near",
  });
});


test("address-specific hub discovery resolves the parcel zone before ranking eligible hubs", async () => {
  const { NIGERIA_GEOGRAPHY_SOURCE } = await import("../seed/nigeria-geography.js");
  const polygon = (west, south, east, north) => ({
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  });
  const dataset = {
    id: "dataset-hub-address",
    sourceVersion: "grid3-hub-address",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "e".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
  };
  const key = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const zone = {
    id: "resolved-parcel-zone",
    code: "ZONE-1",
    name: "Zone 1",
    boundaryGeoJson: polygon(3.6, 4.6, 4.4, 5.4),
    state: { id: "state-1", code: "NG-XX", name: "Test State", country: { code: "NG" } },
    lga: { id: "lga-1", code: "LGA-1", name: "Test LGA" },
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
  };
  let transactionOptions;
  let zoneQuery;
  let rankedQuery;
  const tx = {
    serviceZone: { findMany: async args => { zoneQuery = args; return [zone]; } },
    administrativeBoundaryDataset: { findFirst: async () => dataset },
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
    state: { findMany: async () => [] },
  };
  const prismaClient = {
    $transaction: async (callback, options) => {
      transactionOptions = options;
      return callback(tx);
    },
    $queryRaw: async query => { rankedQuery = query; return []; },
  };
  const service = createHubPointsService({
    prismaClient,
    clock: () => new Date("2026-11-26T12:00:00.000Z"),
  });
  const result = await service.listDiscoverable({
    countryCode: "NG",
    latitude: 5,
    longitude: 4,
    mode: "SERVICEABLE",
    radiusMeters: 8000,
    limit: 10,
  });

  assert.equal(transactionOptions.isolationLevel, "Serializable");
  assert.equal(zoneQuery.select.availability.where.serviceType, "PARCEL_DELIVERY");
  assert.equal(zoneQuery.select.lgaAssociations.select.serviceAvailabilities.where.serviceType, "PARCEL_DELIVERY");
  assert.match(rankedQuery.sql, /sz\.id =/);
  assert.ok(rankedQuery.values.includes("resolved-parcel-zone"));
  assert.deepEqual(result, { data: [], nextCursor: null });
});

test("address-specific hub discovery rejects a client zone filter that conflicts with resolved coordinates", async () => {
  const { NIGERIA_GEOGRAPHY_SOURCE } = await import("../seed/nigeria-geography.js");
  const polygon = (west, south, east, north) => ({
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  });
  const dataset = {
    id: "dataset-hub-mismatch",
    sourceVersion: "grid3-hub-mismatch",
    verificationStatus: "VERIFIED",
    verificationReportSha256: "f".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    verifiedAt: new Date("2026-11-21T00:00:00.000Z"),
  };
  const key = `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`;
  const tx = {
    serviceZone: { findMany: async () => [{
      id: "resolved-zone", code: "ZONE", name: "Zone",
      boundaryGeoJson: polygon(3.6, 4.6, 4.4, 5.4),
      state: { id: "state-1" }, lga: { id: "lga-1" },
      availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
    }] },
    administrativeBoundaryDataset: { findFirst: async () => dataset },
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
    state: { findMany: async () => [] },
  };
  const service = createHubPointsService({
    prismaClient: { $transaction: async callback => callback(tx) },
    clock: () => new Date("2026-11-26T12:00:00.000Z"),
  });

  await assert.rejects(
    () => service.listDiscoverable({
      countryCode: "NG", latitude: 5, longitude: 4,
      mode: "SERVICEABLE", serviceZoneId: "client-guessed-zone",
    }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
});

test("LGA discovery resolves each hub's coordinates instead of reading LGA from the State service zone", async () => {
  const makePoint = (id, latitude) => ({
    id, name: id, address: "Lagos", latitude: String(latitude), longitude: "3.3",
    openingHours: null, acceptedParcelTypes: [],
    publicServices: [{ acceptsDropOff: true, supportsCollection: false, customerInstructions: null, publicNotice: null }],
    serviceZone: {
      id: "state-zone", code: "NG-LA", name: "Lagos",
      lga: null,
      state: { id: "state-1", code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    },
  });
  const points = [makePoint("ikeja-hub", 6.6), makePoint("other-hub", 6.8)];
  let queryArgs;
  let inputSource;
  const service = createHubPointsService({
    prismaClient: {
      hubPoint: { findMany: async args => { queryArgs = args; return points; } },
      lGA: {
        findMany: async () => [{
          id: "lga-ikeja",
          name: "Ikeja",
          state: { id: "state-1", code: "NG-LA", name: "Lagos" },
        }],
      },
    },
    geographicIntelligence: {
      resolveCoordinatesBatch: async ({ locations, inputSource: source }) => {
        inputSource = source;
        return {
          status: "RESOLVED",
          points: Object.fromEntries(locations.map(location => [location.key, {
            administrative: {
              stateId: "state-1",
              lgaId: location.key === "hub_ikeja-hub" ? "lga-ikeja" : "lga-other",
            },
            provenance: { resolutionMethod: "VERIFIED_ADMINISTRATIVE_POLYGON_CONTAINMENT" },
          }])),
        };
      },
    },
    clock: () => new Date("2026-11-17T12:00:00.000Z"),
  });

  const result = await service.listDiscoverable({
    countryCode: "NG", stateCode: "NG-LA", lgaName: "Ikeja", limit: 20,
  });

  assert.equal(queryArgs.where.serviceZone.lga, undefined);
  assert.deepEqual(result.data.map(item => item.id), ["ikeja-hub"]);
  assert.equal(inputSource, "HUB_LOCATION");
  assert.equal(result.data[0].serviceZone.lga, null);
  assert.equal(result.data[0].hubLocation.lgaName, "Ikeja");
  assert.equal(result.data[0].hubLocation.lgaId, "lga-ikeja");
  assert.equal(result.data[0].hubLocation.resolutionMethod, "VERIFIED_ADMINISTRATIVE_POLYGON_CONTAINMENT");
});


test("canonical SERVICEABLE hub discovery resolves the customer address without boundary polygons", async () => {
  let transactionOptions;
  let serviceZoneQuery;
  let geographicResolutionCalls = 0;
  const zone = {
    id: "canonical-parcel-zone",
    code: "IKEJA",
    name: "Ikeja",
    state: { id: "state-1", code: "NG-LA", name: "Lagos", country: { code: "NG", name: "Nigeria" } },
    lga: { id: "lga-1", name: "Ikeja" },
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }],
  };
  const tx = {
    lGA: {
      findFirst: async ({ where }) => where.id === "lga-1" && where.stateId === "state-1"
        ? { id: "lga-1", stateId: "state-1" }
        : null,
    },
    serviceZone: {
      findMany: async args => { serviceZoneQuery = args; return [zone]; },
    },
  };
  const service = createHubPointsService({
    prismaClient: {
      $transaction: async (callback, options) => {
        transactionOptions = options;
        return callback(tx);
      },
      $queryRaw: async () => [],
      hubPoint: { findMany: async () => [] },
    },
    geographicIntelligence: {
      resolveCoordinatesBatch: async () => {
        geographicResolutionCalls += 1;
        return { status: "UNRESOLVED", code: "ADMIN_BOUNDARY_UNAVAILABLE" };
      },
    },
    clock: () => new Date("2026-11-26T12:00:00.000Z"),
  });
  const result = await service.listDiscoverable({
    countryCode: "NG",
    latitude: 6.6,
    longitude: 3.3,
    mode: "SERVICEABLE",
    addressStateId: "state-1",
    addressLgaId: "lga-1",
    radiusMeters: 8000,
    limit: 10,
  });
  assert.equal(transactionOptions.isolationLevel, "Serializable");
  assert.equal(serviceZoneQuery.where.id, undefined);
  assert.equal(serviceZoneQuery.select.lgaAssociations.select.serviceAvailabilities.where.serviceType, "PARCEL_DELIVERY");
  assert.equal(geographicResolutionCalls, 0);
  assert.deepEqual(result, { data: [], nextCursor: null });
});
