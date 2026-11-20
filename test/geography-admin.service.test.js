import test from "node:test";
import assert from "node:assert/strict";
import { createGeographyAdminService } from "../src/modules/geography/geography.admin.service.js";

function prismaMock(overrides = {}) {
  const models = () => ({
    country: { findUnique: async () => null, create: async ({ data }) => ({ id: "country-1", ...data }), update: async ({ data }) => data, count: async () => 0, ...overrides.country },
    state: { findUnique: async () => null, create: async ({ data }) => ({ id: "state-1", ...data }), update: async ({ data }) => data, count: async () => 0, ...overrides.state },
    lGA: { findUnique: async () => null, create: async ({ data }) => ({ id: "lga-1", ...data }), update: async ({ data }) => data, delete: async ({ where }) => where, ...overrides.lGA },
    serviceZone: { count: async () => 0, ...overrides.serviceZone },
    administrativeBoundaryDataset: { findFirst: async () => null, ...overrides.administrativeBoundaryDataset },
  });
  const root = models();
  root.$transaction = async callback => callback({
    ...models(),
    operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
  });
  return root;
}

test("state creation requires an active country, normalizes code and writes an audit event", async () => {
  const prisma = prismaMock({ country: { findUnique: async () => ({ id: "country-1", isActive: true }) } });
  const service = createGeographyAdminService({ prismaClient: prisma });
  const state = await service.createState({ countryId: "country-1", code: "lag", name: "Lagos" }, "admin-1");
  assert.equal(state.code, "LAG");
});

test("state activation is blocked while its country is inactive", async () => {
  const prisma = prismaMock({ state: { findUnique: async () => ({ id: "state-1", country: { isActive: false } }) } });
  const service = createGeographyAdminService({ prismaClient: prisma });
  await assert.rejects(service.setStateActive("state-1", true, "admin-1"), { code: "COUNTRY_INACTIVE", statusCode: 409 });
});

test("state deactivation is blocked while active service zones remain", async () => {
  const prisma = prismaMock({
    state: { findUnique: async () => ({ id: "state-1", country: { isActive: true } }) },
    serviceZone: { count: async () => 1 },
  });
  const service = createGeographyAdminService({ prismaClient: prisma });
  await assert.rejects(service.setStateActive("state-1", false, "admin-1"), { code: "ACTIVE_SERVICE_ZONES_EXIST", statusCode: 409 });
});

test("LGA creation requires active parent geography and normalizes optional code", async () => {
  const prisma = prismaMock({ state: { findUnique: async () => ({ id: "state-1", isActive: true, country: { isActive: true } }) } });
  const service = createGeographyAdminService({ prismaClient: prisma });
  const lga = await service.createLga({ stateId: "state-1", code: "ikeja", name: "Ikeja" }, "admin-1");
  assert.equal(lga.code, "IKEJA");
});

test("an LGA referenced by a service zone cannot be deleted", async () => {
  const prisma = prismaMock({ lGA: { findUnique: async () => ({ id: "lga-1", _count: { zones: 2 } }) } });
  const service = createGeographyAdminService({ prismaClient: prisma });
  await assert.rejects(service.deleteLga("lga-1", "admin-1"), { code: "LGA_IN_USE", statusCode: 409 });
});


test("geography mutations use serializable transactions", async () => {
  let options;
  const prisma = prismaMock();
  prisma.$transaction = async (callback, transactionOptions) => {
    options = transactionOptions;
    return callback({
      country: { create: async ({ data }) => ({ id: "country-1", ...data }) },
      operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
    });
  };
  const service = createGeographyAdminService({ prismaClient: prisma });

  await service.createCountry({ code: "ng", name: "Nigeria" }, "admin-1");

  assert.deepEqual(options, { isolationLevel: "Serializable" });
});

test("geography mutations retry serialization conflicts up to two times", async () => {
  let attempts = 0;
  const prisma = prismaMock();
  prisma.$transaction = async (callback, transactionOptions) => {
    assert.deepEqual(transactionOptions, { isolationLevel: "Serializable" });
    attempts += 1;
    if (attempts < 3) {
      const error = new Error("Serialization conflict");
      error.code = "P2034";
      throw error;
    }
    return callback({
      country: { create: async ({ data }) => ({ id: "country-1", ...data }) },
      operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
    });
  };
  const service = createGeographyAdminService({ prismaClient: prisma });

  await service.createCountry({ code: "ng", name: "Nigeria" }, "admin-1");

  assert.equal(attempts, 3);
});

test("geography mutations do not retry non-serialization failures", async () => {
  let attempts = 0;
  const failure = new Error("Database unavailable");
  const prisma = prismaMock();
  prisma.$transaction = async () => {
    attempts += 1;
    throw failure;
  };
  const service = createGeographyAdminService({ prismaClient: prisma });

  await assert.rejects(service.createCountry({ code: "ng", name: "Nigeria" }, "admin-1"), failure);
  assert.equal(attempts, 1);
});

test("LGA reference boundary resolves only an exact LGA and parent-state match", async () => {
  const geometry = { type: "Polygon", coordinates: [[[3, 6], [3.1, 6], [3.1, 6.1], [3, 6]]] };
  const prisma = prismaMock({
    lGA: { findUnique: async () => ({ id: "lga-1", name: "Ikeja", state: { name: "Lagos" } }) },
    administrativeBoundaryDataset: {
      findFirst: async () => ({
        sourceName: "GRID3 Nigeria boundaries", sourceVersion: "v1", attribution: "GRID3",
        license: "CC BY 4.0", retrievedAt: new Date("2026-01-01T00:00:00.000Z"),
        features: [{ geometry, validationStatus: "STRUCTURE_VALIDATED" }],
      }),
    },
  });
  const result = await createGeographyAdminService({ prismaClient: prisma }).getLgaReferenceBoundary("lga-1");
  assert.equal(result.available, true);
  assert.deepEqual(result.geometry, geometry);
  assert.equal(result.source.license, "CC BY 4.0");
});

test("LGA reference boundary refuses ambiguous source matches", async () => {
  const prisma = prismaMock({
    lGA: { findUnique: async () => ({ id: "lga-1", name: "Ikeja", state: { name: "Lagos" } }) },
    administrativeBoundaryDataset: {
      findFirst: async () => ({ features: [{}, {}] }),
    },
  });
  const result = await createGeographyAdminService({ prismaClient: prisma }).getLgaReferenceBoundary("lga-1");
  assert.equal(result.available, false);
  assert.equal(result.reason, "AMBIGUOUS_MATCH");
});
