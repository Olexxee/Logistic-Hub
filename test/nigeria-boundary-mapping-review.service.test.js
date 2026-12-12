import test from "node:test";
import assert from "node:assert/strict";
import { createNigeriaBoundaryMappingReviewService } from "../src/modules/geography/nigeria-boundary-mapping-review.service.js";
import {
  NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  NIGERIA_CANONICAL_SNAPSHOT_KEY,
} from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

const now = new Date("2026-11-30T12:00:00.000Z");
const evidence = [
  {
    title: "Official administrative identity",
    publisher: "National Statistics Authority",
    url: "https://example.gov.ng/admin",
    evidenceType: "OFFICIAL_LIST",
    supports: ["IDENTITY", "PARENT_STATE"],
    relevanceRationale: "Confirms the administrative identity.",
  },
  {
    title: "Independent State record",
    publisher: "Osun State Government",
    url: "https://osun.gov.ng/admin",
    evidenceType: "ADMINISTRATIVE_REFERENCE",
    supports: ["IDENTITY", "PARENT_STATE"],
    relevanceRationale: "Independently confirms identity and parentage.",
  },
];

function fixture(level = "STATE", { digest = NIGERIA_CANONICAL_SNAPSHOT_DIGEST, existingEvidence = {} } = {}) {
  const dataset = {
    id: "grid3-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "source-version", verificationStatus: "PENDING",
    verificationRevision: 4, updatedAt: new Date("2026-11-30T10:00:00.000Z"),
  };
  const corroboratingDataset = { id: "ocha-dataset", sourceKey: "OCHA_NGA_COD_AB_V01" };
  const state = { id: "canonical-osun", countryId: "nigeria", code: "NG-OS", name: "Osun", country: { code: "NG" }, lgas: [] };
  const lga = { id: "canonical-ife-central", stateId: state.id, code: "NG030011", name: "Ife Central", state };
  state.lgas = [lga];
  const sourceState = { id: "source-state", datasetId: dataset.id, level: "STATE", sourceFeatureId: "grid3-osun", sourceCode: "OS", sourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const ochaState = { id: "ocha-state", datasetId: corroboratingDataset.id, level: "STATE", sourceFeatureId: "ocha-osun", sourceCode: "NG030", sourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const sourceFeature = level === "STATE"
    ? { ...sourceState }
    : { id: "source-lga", datasetId: dataset.id, level: "LGA", sourceFeatureId: "grid3-ife-central", sourceCode: "30011", sourceName: "Ife Central", parentSourceCode: "OS", parentSourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const corroboratingFeature = level === "STATE"
    ? { ...ochaState }
    : { id: "ocha-lga", datasetId: corroboratingDataset.id, level: "LGA", sourceFeatureId: "ocha-ife-central", sourceCode: "NG030011", sourceName: "Ife Central", parentSourceCode: "NG030", parentSourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const existing = {
    id: "pending-mapping", datasetId: dataset.id, featureId: sourceFeature.id,
    featureLevel: level, stateId: state.id, ...(level === "LGA" ? { lgaId: lga.id } : {}),
    reviewStatus: "PENDING", canonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    mappingMethod: "PROVISIONAL_CROSSWALK_V1",
    evidence: { canonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST, ...existingEvidence },
    reviewedByUserId: null, reviewedAt: null,
  };
  const approvedParentMapping = {
    id: "approved-parent-state", datasetId: dataset.id, featureId: sourceState.id,
    stateId: state.id, reviewStatus: "APPROVED",
    canonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    mappingMethod: "EXACT_NAME_AND_HIERARCHY",
    evidence: { canonicalSnapshot: { key: NIGERIA_CANONICAL_SNAPSHOT_KEY, digest } },
    reviewedByUserId: "prior-reviewer", reviewedAt: now,
  };
  const writes = { mapping: null, audit: null, revision: null };
  const tx = {
    user: { findUnique: async () => ({ id: "admin-reviewer", role: "ADMIN", status: "ACTIVE" }) },
    administrativeBoundaryDataset: {
      findUnique: async ({ where }) => where.id === corroboratingDataset.id ? corroboratingDataset : dataset,
      updateMany: async args => { writes.revision = args; dataset.verificationRevision += 1; return { count: 1 }; },
    },
    administrativeBoundaryFeature: {
      findFirst: async ({ where }) => where.datasetId === sourceFeature.datasetId && where.level === level ? sourceFeature
        : where.datasetId === corroboratingFeature.datasetId && where.level === level ? corroboratingFeature : null,
      findMany: async ({ where }) => {
        if (where.datasetId === dataset.id) return [sourceState];
        if (where.datasetId === corroboratingDataset.id) return [ochaState];
        return [];
      },
    },
    state: {
      findMany: async () => [state],
      findUnique: async () => state,
    },
    lGA: { findUnique: async () => lga },
    administrativeBoundaryStateMapping: {
      findUnique: async ({ where }) => {
        const featureId = where.datasetId_featureId.featureId;
        if (level === "STATE" && featureId === sourceFeature.id) return existing;
        if (featureId === sourceState.id) return approvedParentMapping;
        if (featureId === ochaState.id) return { ...approvedParentMapping, datasetId: corroboratingDataset.id, featureId: ochaState.id };
        return null;
      },
      findFirst: async () => null,
      update: async ({ data }) => { writes.mapping = { ...existing, ...data }; return writes.mapping; },
      create: async ({ data }) => { writes.mapping = { id: "new-mapping", ...data }; return writes.mapping; },
    },
    administrativeBoundaryLgaMapping: {
      findUnique: async () => existing,
      findFirst: async () => null,
      update: async ({ data }) => { writes.mapping = { ...existing, ...data }; return writes.mapping; },
      create: async ({ data }) => { writes.mapping = { id: "new-mapping", ...data }; return writes.mapping; },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { writes.audit = data; return { id: "audit-1", ...data }; },
    },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  const service = createNigeriaBoundaryMappingReviewService({
    prismaClient,
    digestCanonicalSnapshot: () => digest,
  });
  const input = {
    datasetId: dataset.id,
    featureId: sourceFeature.id,
    corroboratingDatasetId: corroboratingDataset.id,
    corroboratingFeatureId: corroboratingFeature.id,
    ...(level === "STATE" ? { stateId: state.id } : { lgaId: lga.id }),
    reviewStatus: "APPROVED",
    classification: "EXACT_NAME_AND_HIERARCHY",
    spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.96, rationale: "Comparable source polygons." },
    evidence: level === "STATE" ? [evidence[0]] : evidence,
    rationale: "Independent source identity and hierarchy evidence reviewed.",
  };
  return { service, input, writes, existing, sourceFeature, state, lga, tx };
}

test("State review persists the snapshot version key separately from the digest", async () => {
  const f = fixture("STATE");
  const result = await f.service.review({ actorUserId: "admin-reviewer", level: "STATE", input: f.input });
  assert.equal(result.canonicalSnapshotKey, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.equal(result.canonicalSnapshotDigest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
  assert.equal(f.writes.mapping.canonicalSnapshotKey, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.deepEqual(f.writes.mapping.evidence.canonicalSnapshot, {
    key: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  });
  assert.equal(f.writes.mapping.evidence.sourceCandidateEvidence.canonicalSnapshotDigest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
  assert.equal(f.writes.audit.metadata.canonicalSnapshotKey, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.equal(f.writes.audit.metadata.canonicalSnapshotDigest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
  assert.equal(f.writes.mapping.reviewedByUserId, "admin-reviewer");
  assert.ok(f.writes.mapping.reviewedAt instanceof Date);
  assert.equal(f.writes.revision.where.verificationRevision, 4);
  assert.equal(Object.hasOwn(f.writes.revision.where, "updatedAt"), false, "the monotonic revision is the sole dataset concurrency token");
});

test("LGA review uses the same snapshot contract and requires an approved parent State", async () => {
  const f = fixture("LGA");
  const result = await f.service.review({ actorUserId: "admin-reviewer", level: "LGA", input: f.input });
  assert.equal(result.canonicalSnapshotKey, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.equal(result.canonicalSnapshotDigest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
  assert.equal(f.writes.mapping.evidence.canonicalSnapshot.digest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
  assert.equal(f.writes.audit.metadata.canonicalSnapshotKey, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.equal(f.writes.audit.metadata.canonicalSnapshotDigest, NIGERIA_CANONICAL_SNAPSHOT_DIGEST);
});

test("review rejects a canonical snapshot digest that differs from the pinned snapshot", async () => {
  const f = fixture("STATE", { digest: "0".repeat(64) });
  await assert.rejects(
    f.service.review({ actorUserId: "admin-reviewer", level: "STATE", input: f.input }),
    { code: "CANONICAL_SNAPSHOT_CHANGED", statusCode: 409 },
  );
  assert.equal(f.writes.mapping, null);
  assert.equal(f.writes.audit, null);
});

test("review rejects an LGA approval when the parent State is not approved", async () => {
  const f = fixture("LGA");
  const originalFindUnique = f.tx.administrativeBoundaryStateMapping.findUnique;
  f.tx.administrativeBoundaryStateMapping.findUnique = async ({ where }) => {
    if (where.datasetId_featureId.featureId === "source-state") return null;
    return originalFindUnique({ where });
  };
  await assert.rejects(
    f.service.review({ actorUserId: "admin-reviewer", level: "LGA", input: f.input }),
    { code: "LGA_PARENT_STATE_MAPPING_NOT_APPROVED", statusCode: 409 },
  );
  assert.equal(f.writes.mapping, null);
  assert.equal(f.writes.audit, null);
});

test("review rejects a canonical target already assigned to another source feature", async () => {
  const f = fixture("STATE");
  f.tx.administrativeBoundaryStateMapping.findFirst = async () => ({ id: "other-state-mapping" });
  await assert.rejects(
    f.service.review({ actorUserId: "admin-reviewer", level: "STATE", input: f.input }),
    { code: "CANONICAL_TARGET_ALREADY_MAPPED", statusCode: 409 },
  );
  assert.equal(f.writes.mapping, null);
});
