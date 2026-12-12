import test from "node:test";
import assert from "node:assert/strict";
import { createNigeriaBoundaryAttestationService } from "../src/modules/geography/nigeria-boundary-attestation.service.js";

const sourceVersion = `${"a".repeat(64)}-${"b".repeat(64)}`;
const dataset = {
  id: "dataset-1",
  sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion,
  sourceName: "GRID3 Nigeria",
  sourceUrl: "https://grid3.gov.ng/",
  license: "CC BY 4.0",
  attribution: "GRID3 source attribution",
  retrievedAt: new Date("2026-11-21T00:00:00.000Z"),
  manifest: {
    files: {
      states: { sha256: "a".repeat(64) },
      lgas: { sha256: "b".repeat(64) },
    },
  },
  verificationStatus: "PENDING",
  verificationRevision: 0,
  updatedAt: new Date("2026-11-21T00:00:00.000Z"),
};

function client() {
  let transactions = 0;
  let featureReads = 0;
  let revision = 0;
  return {
    get transactions() { return transactions; },
    get featureReads() { return featureReads; },
    setRevision(value) { revision = value; },
    administrativeBoundaryDataset: {
      findUnique: async ({ where }) => ({
        ...dataset,
        sourceKey: where.sourceKey_sourceVersion.sourceKey,
        sourceVersion: where.sourceKey_sourceVersion.sourceVersion,
        verificationRevision: revision,
      }),
    },
    administrativeBoundaryFeature: {
      findMany: async () => { featureReads += 1; return []; },
      groupBy: async () => [
        { level: "STATE", validationStatus: "STRUCTURE_VALIDATED", _count: { _all: 37 } },
        { level: "LGA", validationStatus: "STRUCTURE_VALIDATED", _count: { _all: 774 } },
      ],
      count: async ({ where }) => where.level === "STATE" ? 1 : 30,
    },
    administrativeBoundaryStateMapping: {
      findMany: async () => [],
      groupBy: async () => [{ reviewStatus: "PENDING", stateId: "osun-state", _count: { _all: 1 } }],
    },
    administrativeBoundaryLgaMapping: {
      findMany: async () => [],
      groupBy: async () => [{ reviewStatus: "PENDING", stateId: "osun-state", _count: { _all: 30 } }],
    },
    administrativeBoundaryOperationalScope: { findMany: async () => [] },
    state: {
      findMany: async args => args.select
        ? [{ id: "osun-state", code: "NG-OS", name: "Osun", isActive: true, _count: { lgas: 30 } }]
        : [],
    },
    $transaction: async () => { transactions += 1; },
  };
}

const sourceReleaseLoader = async () => ({
  dataset: { sourceVersion },
  features: [],
});

test("attestation report is read-only and blocks incomplete source/mapping snapshots", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });
  const result = await service.getReport();

  assert.equal(result.report.outcome, "REVIEW_REQUIRED");
  assert.equal(result.approvalAllowed, false);
  assert.match(result.reportSha256, /^[a-f0-9]{64}$/);
  assert.equal(db.transactions, 0);
});

test("attestation rejects a stale report digest before opening a transaction", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });

  await assert.rejects(
    service.attest({ actorUserId: "admin-1", reportSha256: "0".repeat(64) }),
    error => error.code === "ATTESTATION_REPORT_STALE" && error.statusCode === 409,
  );
  assert.equal(db.transactions, 0);
});

test("attestation refuses a matching report that still contains findings", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });
  const report = await service.getReport();

  await assert.rejects(
    service.attest({ actorUserId: "admin-1", reportSha256: report.reportSha256 }),
    error => error.code === "BOUNDARY_DATASET_REVIEW_REQUIRED" && error.statusCode === 409,
  );
  assert.equal(db.transactions, 0);
});


test("boundary report reuses a computed snapshot while dataset revision and canonical digest are unchanged", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });

  const first = await service.getReport();
  const second = await service.getReport();

  assert.equal(db.featureReads, 1, "the expensive feature/geometry report is built once per unchanged revision");
  assert.equal(first.reportSha256, second.reportSha256);
  assert.notEqual(first.report, second.report);
  assert.equal(db.transactions, 0);
});


test("boundary report cache invalidates when the authoritative dataset revision changes", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });

  await service.getReport();
  db.setRevision(1);
  await service.getReport();

  assert.equal(db.featureReads, 2, "a changed revision forces complete report recomputation");
});


test("fast boundary overview returns grouped counts without loading geometry or building the full report", async () => {
  const db = client();
  const service = createNigeriaBoundaryAttestationService({ prismaClient: db, sourceReleaseLoader });
  const overview = await service.getOverview();

  assert.equal(overview.dataset.sourceKey, "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES");
  assert.equal(overview.counts.sourceFeatures.states, 37);
  assert.equal(overview.counts.sourceFeatures.lgas, 774);
  assert.equal(overview.counts.canonicalGeography.lgas, 30);
  assert.equal(overview.osun.sourceLgaFeatureCount, 30);
  assert.equal(overview.osun.pendingStateMappings, 1);
  assert.equal(overview.osun.pendingLgaMappings, 30);
  assert.equal(overview.provisionalOsunEligible, true);
  assert.equal(db.featureReads, 0, "the overview must not load any feature geometry");
  assert.equal(db.transactions, 0);
});
