import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { createServiceZonesRouter } from "../src/modules/geography/service-zones.routes.js";

async function requestAs(role) {
  const calls = [];
  const prismaClient = {
    administrativeBoundaryDataset: {
      findMany: async args => {
        calls.push(["datasets", args]);
        return [{
          id: "dataset-1",
          sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
          sourceVersion: "test-v1",
          verificationStatus: "VERIFIED",
          verifiedAt: new Date("2026-11-20T00:00:00.000Z"),
          verificationReportSha256: "a".repeat(64),
          verificationRevision: 2,
          createdAt: new Date("2026-11-19T00:00:00.000Z"),
          updatedAt: new Date("2026-11-20T00:00:00.000Z"),
        }];
      },
    },
    administrativeBoundaryFeature: {
      findMany: async args => {
        calls.push(["features", args]);
        return [{ level: "STATE", validationStatus: "STRUCTURE_VALIDATED" }, { level: "LGA", validationStatus: "STRUCTURE_VALIDATED" }];
      },
    },
    administrativeBoundaryStateMapping: {
      findMany: async args => {
        calls.push(["stateMappings", args]);
        return [{ reviewStatus: "APPROVED", canonicalSnapshotKey: "snapshot-v1" }];
      },
    },
    administrativeBoundaryLgaMapping: {
      findMany: async args => {
        calls.push(["lgaMappings", args]);
        return [{ reviewStatus: "PENDING", canonicalSnapshotKey: "snapshot-v1" }];
      },
    },
    serviceZone: {
      findMany: async args => {
        calls.push(["zones", args]);
        return [
          {
            id: "zone-delyx", code: "NG-OS-IS", name: "Delyx Ife Central", isActive: false,
            lgaId: null, coverageScope: "SELECTED_LGAS",
            lgaAssociations: [
              { lgaId: "lga-ife-central", lga: { id: "lga-ife-central", code: "NG030011", name: "Ife Central" } },
              { lgaId: "lga-ife-east", lga: { id: "lga-ife-east", code: "NG030012", name: "Ife East" } },
            ],
            state: { code: "NG-OS", name: "Osun", isActive: true, country: { code: "NG", isActive: true } },
            lga: null,
            availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
          },
          {
            id: "zone-emerson", code: "OS-OS-OSU", name: "Emerson", isActive: true, lgaId: "lga-1",
            coverageScope: "SELECTED_LGAS", lgaAssociations: [],
            state: { code: "NG-OS", name: "Osun", isActive: true, country: { code: "NG", isActive: true } },
            lga: { code: "NG030030", name: "Osogbo" },
            availability: [{ isEnabled: true, startsAt: null, endsAt: null }],
          },
        ];
      },
    },
  };
  const options = {
    prismaClient,
    authMiddleware: (req, _res, next) => { req.user = { id: "user-1", role }; next(); },
    roleMiddleware: expected => (req, res, next) => req.user.role === expected
      ? next()
      : res.status(403).json({ success: false, error: { code: "FORBIDDEN" } }),
  };
  const app = express();
  app.use("/service-zones", createServiceZonesRouter(options));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/service-zones/admin/diagnostics/canonical-boundaries`);
    return { status: response.status, body: await response.json(), calls };
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("canonical boundary diagnostics are restricted to ADMIN", async () => {
  assert.equal((await requestAs("CUSTOMER")).status, 403);
  assert.equal((await requestAs("SUPPORT")).status, 403);
});

test("canonical boundary diagnostics expose verification metadata and counts without geometry or raw checksum", async () => {
  const result = await requestAs("ADMIN");
  assert.equal(result.status, 200);
  assert.equal(result.body.data.datasets[0].verificationStatus, "VERIFIED");
  assert.equal(result.body.data.datasets[0].hasVerificationReportChecksum, true);
  assert.equal(result.body.data.latestDatasetInventory.featureCount, 2);
  assert.deepEqual(result.body.data.latestDatasetInventory.lgaMappingReviewCounts, { PENDING: 1 });
  assert.deepEqual(result.body.data.relevantZones.map(zone => zone.code), ["NG-OS-IS", "OS-OS-OSU"]);
  const delyx = result.body.data.relevantZones[0];
  assert.equal(delyx.coverageScope, "SELECTED_LGAS");
  assert.equal(delyx.hasLgaAssignment, true);
  assert.deepEqual(delyx.lgaAssociations.map(lga => lga.code), ["NG030011", "NG030012"]);
  assert.deepEqual(result.calls.find(([kind]) => kind === "zones")[1].where.OR[0],
    { name: { contains: "Delyx", mode: "insensitive" } });
  assert.deepEqual(result.calls.find(([kind]) => kind === "zones")[1].where.OR[2],
    { code: { in: ["NG-OS-IS", "OS-OS-OSU"] } });
  const serialized = JSON.stringify(result.body);
  assert.equal(serialized.includes("geometry"), false);
  assert.equal(serialized.includes("verificationReportSha256"), false);
  assert.equal(serialized.includes("aaaaaaaa"), false);
  assert.equal(result.calls.every(([kind]) => ["datasets", "features", "stateMappings", "lgaMappings", "zones"].includes(kind)), true);
});
