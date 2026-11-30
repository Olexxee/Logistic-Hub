import test from "node:test";
import assert from "node:assert/strict";
import { loadOperationalNigeriaAdministrativeBoundarySnapshot } from "../src/modules/geography/nigeria-administrative-snapshot.repository.js";

function prismaFixture({ verified = null, pending = null, scopes = [] } = {}) {
  const calls = [];
  const prisma = {
    administrativeBoundaryDataset: {
      findFirst: async ({ where }) => {
        calls.push(["dataset", where.verificationStatus]);
        return where.verificationStatus === "VERIFIED" ? verified : pending;
      },
    },
    administrativeBoundaryOperationalScope: {
      findMany: async args => { calls.push(["scopes", args.where]); return scopes; },
    },
    administrativeBoundaryFeature: { findMany: async () => [] },
    administrativeBoundaryStateMapping: { findMany: async () => [] },
    administrativeBoundaryLgaMapping: { findMany: async () => [] },
    state: { findMany: async () => [] },
  };
  return { prisma, calls };
}

test("prefers a verified nationwide boundary snapshot without consulting provisional scopes", async () => {
  const verified = { id: "verified", verificationStatus: "VERIFIED" };
  const { prisma, calls } = prismaFixture({ verified });
  const snapshot = await loadOperationalNigeriaAdministrativeBoundarySnapshot(prisma);
  assert.equal(snapshot.dataset.id, "verified");
  assert.deepEqual(snapshot.operationalScopes, []);
  assert.equal(calls.some(([kind]) => kind === "scopes"), false);
});

test("loads a pending dataset only when an enabled provisional scope exists", async () => {
  const pending = { id: "pending", verificationStatus: "PENDING" };
  const scopes = [{ id: "scope-osun", datasetId: "pending", stateId: "osun", status: "ENABLED" }];
  const { prisma, calls } = prismaFixture({ pending, scopes });
  const snapshot = await loadOperationalNigeriaAdministrativeBoundarySnapshot(prisma);
  assert.equal(snapshot.dataset.id, "pending");
  assert.deepEqual(snapshot.operationalScopes, scopes);
  assert.ok(calls.some(([kind, where]) => kind === "scopes" && where.status === "ENABLED"));
});

test("does not load a pending dataset when no provisional scope exists", async () => {
  const pending = { id: "pending", verificationStatus: "PENDING" };
  const { prisma } = prismaFixture({ pending });
  assert.equal(await loadOperationalNigeriaAdministrativeBoundarySnapshot(prisma), null);
});
