import test from "node:test";
import assert from "node:assert/strict";
import { nigeriaBoundaryMappingReviewSchema } from "../src/modules/geography/nigeria-boundary-mapping-review.validator.js";
import { createNigeriaBoundaryMappingReviewService } from "../src/modules/geography/nigeria-boundary-mapping-review.service.js";
import { NIGERIA_CANONICAL_SNAPSHOT_DIGEST } from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

const digestCanonicalSnapshot = () => NIGERIA_CANONICAL_SNAPSHOT_DIGEST;

const baseInput = {
  datasetId: "dataset-1",
  featureId: "feature-1",
  corroboratingDatasetId: "dataset-2",
  corroboratingFeatureId: "feature-2",
  stateId: "state-1",
  reviewStatus: "APPROVED",
  classification: "EXACT_NAME_AND_HIERARCHY",
  spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.99 },
  evidence: [{
    title: "Official State register",
    publisher: "Publisher A",
    url: "https://example.gov.ng/states",
    evidenceType: "OFFICIAL_LIST",
    supports: ["IDENTITY"],
    relevanceRationale: "Identifies the canonical State.",
  }],
  rationale: "Independent identity evidence and spatial comparison reviewed.",
};

test("requires corroborating dataset and feature as a pair", () => {
  const parsed = nigeriaBoundaryMappingReviewSchema.safeParse({
    ...baseInput,
    corroboratingFeatureId: undefined,
  });
  assert.equal(parsed.success, false);
});

test("rejects approval of unresolved identity", () => {
  const parsed = nigeriaBoundaryMappingReviewSchema.safeParse({
    ...baseInput,
    classification: "UNRESOLVED_IDENTITY",
  });
  assert.equal(parsed.success, false);
});

test("requires an active ADMIN reviewer before reading or mutating mapping records", async () => {
  let datasetRead = false;
  const tx = {
    user: { findUnique: async () => ({ id: "reviewer-1", role: "SUPPORT", status: "ACTIVE" }) },
    administrativeBoundaryDataset: { findUnique: async () => { datasetRead = true; return null; } },
  };
  const prismaClient = {
    $transaction: async callback => callback(tx),
  };
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient, digestCanonicalSnapshot });
  await assert.rejects(
    service.review({ actorUserId: "reviewer-1", level: "STATE", input: baseInput }),
    error => error.code === "ADMIN_REVIEWER_REQUIRED" && error.statusCode === 403,
  );
  assert.equal(datasetRead, false);
});

test("rejects invalid mapping levels without opening a transaction", async () => {
  let transactionStarted = false;
  const prismaClient = {
    $transaction: async callback => {
      transactionStarted = true;
      return callback({});
    },
  };
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient, digestCanonicalSnapshot });
  await assert.rejects(
    service.review({ actorUserId: "reviewer-1", level: "COUNTRY", input: baseInput }),
    error => error.code === "MAPPING_LEVEL_INVALID",
  );
  assert.equal(transactionStarted, false);
});

test("blocks LGA mapping until the source parent State is approved to the same canonical State", async () => {
  let lgaMappingCreated = false;
  const now = new Date("2026-11-29T12:00:00.000Z");
  const canonicalState = {
    id: "state-osun",
    countryId: "country-ng",
    country: { code: "NG" },
    code: "NG-OS",
    name: "Osun",
    lgas: [],
  };
  const dataset = { id: "dataset-grid3", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion: "v1", verificationStatus: "PENDING", verificationRevision: 0, updatedAt: now };
  const sourceFeature = {
    id: "feature-ife",
    datasetId: dataset.id,
    level: "LGA",
    sourceFeatureId: "grid3-ife",
    sourceName: "Ife Central",
    sourceCode: "GRID3-IFE",
    validationStatus: "STRUCTURE_VALIDATED",
    parentSourceCode: "GRID3-OS",
    parentSourceName: "Osun",
  };
  const corroboratingFeature = {
    id: "feature-ocha-ife",
    datasetId: "dataset-ocha",
    level: "LGA",
    sourceFeatureId: "ocha-ife",
    sourceName: "Ife Central",
    sourceCode: "OCHA-IFE",
    validationStatus: "STRUCTURE_VALIDATED",
    parentSourceCode: "OCHA-OS",
    parentSourceName: "Osun",
  };
  const parentFeature = { id: "feature-osun", sourceFeatureId: "grid3-osun" };
  const corroboratingParent = { id: "feature-ocha-osun", sourceFeatureId: "ocha-osun" };
  const tx = {
    user: { findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }) },
    administrativeBoundaryDataset: {
      findUnique: async ({ where }) => where.id === dataset.id ? dataset : ({ id: "dataset-ocha", sourceKey: "OCHA_NGA_COD_AB" }),
    },
    administrativeBoundaryFeature: {
      findFirst: async ({ where }) => {
        if (where.id === sourceFeature.id) return sourceFeature;
        if (where.id === corroboratingFeature.id) return corroboratingFeature;
        return null;
      },
      findMany: async ({ where }) => where.datasetId === dataset.id ? [parentFeature] : [corroboratingParent],
    },
    state: {
      findMany: async () => [canonicalState],
      findUnique: async () => canonicalState,
    },
    lGA: {
      findUnique: async () => ({ id: "lga-ife", name: "Ife Central", state: canonicalState }),
    },
    administrativeBoundaryStateMapping: {
      findUnique: async () => ({ id: "parent-mapping", reviewStatus: "PENDING", stateId: canonicalState.id }),
      findFirst: async () => null,
      create: async () => { throw new Error("State mapping must not be created by this LGA review."); },
    },
    administrativeBoundaryLgaMapping: {
      findUnique: async () => null,
      findFirst: async () => null,
      create: async () => { lgaMappingCreated = true; return {}; },
    },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient, digestCanonicalSnapshot });
  await assert.rejects(
    service.review({
      actorUserId: "admin-1",
      level: "LGA",
      input: {
        datasetId: dataset.id,
        featureId: sourceFeature.id,
        corroboratingDatasetId: "dataset-ocha",
        corroboratingFeatureId: corroboratingFeature.id,
        lgaId: "lga-ife",
        reviewStatus: "APPROVED",
        classification: "EXACT_NAME_AND_HIERARCHY",
        spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.98 },
        evidence: [
          { title: "Official source A", publisher: "Publisher A", url: "https://example.gov.ng/a", evidenceType: "OFFICIAL_LIST", supports: ["IDENTITY", "PARENT_STATE"], relevanceRationale: "Identifies the LGA and parent State." },
          { title: "Independent source B", publisher: "Publisher B", url: "https://example.org/b", evidenceType: "ADMINISTRATIVE_REFERENCE", supports: ["IDENTITY", "PARENT_STATE"], relevanceRationale: "Independently corroborates the identity." },
        ],
        rationale: "Parent-State mapping has not been approved.",
      },
    }),
    error => error.code === "LGA_PARENT_STATE_MAPPING_NOT_APPROVED" && error.statusCode === 409,
  );
  assert.equal(lgaMappingCreated, false);
});


test("rejects canonical State targets outside Nigeria", async () => {
  const dataset = { id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", verificationStatus: "PENDING", verificationRevision: 0, updatedAt: new Date() };
  const sourceFeature = { id: "feature-1", datasetId: dataset.id, level: "STATE", sourceFeatureId: "source-state-1", sourceCode: "SRC-1", sourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const corroboratingFeature = { id: "feature-2", datasetId: "dataset-2", level: "STATE", sourceFeatureId: "source-state-2", sourceCode: "SRC-2", sourceName: "Osun", validationStatus: "STRUCTURE_VALIDATED" };
  const tx = {
    user: { findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }) },
    administrativeBoundaryDataset: {
      findUnique: async ({ where }) => where.id === dataset.id ? dataset : ({ id: "dataset-2", sourceKey: "OCHA_NGA_COD_AB" }),
    },
    administrativeBoundaryFeature: {
      findFirst: async ({ where }) => where.id === sourceFeature.id ? sourceFeature : corroboratingFeature,
    },
    state: {
      findMany: async () => [],
      findUnique: async () => ({ id: "state-foreign", name: "Foreign State", country: { code: "US" } }),
    },
  };
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient: { $transaction: async callback => callback(tx) }, digestCanonicalSnapshot });
  await assert.rejects(
    service.review({ actorUserId: "admin-1", level: "STATE", input: baseInput }),
    error => error.code === "CANONICAL_STATE_OUTSIDE_NIGERIA" && error.statusCode === 409,
  );
});

test("rejects canonical LGA targets outside Nigeria", async () => {
  const dataset = { id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", verificationStatus: "PENDING", verificationRevision: 0, updatedAt: new Date() };
  const sourceFeature = { id: "feature-1", datasetId: dataset.id, level: "LGA", sourceFeatureId: "source-lga-1", sourceCode: "SRC-LGA-1", sourceName: "Ife Central", validationStatus: "STRUCTURE_VALIDATED", parentSourceCode: "SRC-STATE-1", parentSourceName: "Osun" };
  const corroboratingFeature = { id: "feature-2", datasetId: "dataset-2", level: "LGA", sourceFeatureId: "source-lga-2", sourceCode: "SRC-LGA-2", sourceName: "Ife Central", validationStatus: "STRUCTURE_VALIDATED", parentSourceCode: "SRC-STATE-2", parentSourceName: "Osun" };
  const foreignState = { id: "state-foreign", name: "Foreign State", country: { code: "US" } };
  const tx = {
    user: { findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }) },
    administrativeBoundaryDataset: {
      findUnique: async ({ where }) => where.id === dataset.id ? dataset : ({ id: "dataset-2", sourceKey: "OCHA_NGA_COD_AB" }),
    },
    administrativeBoundaryFeature: {
      findFirst: async ({ where }) => where.id === sourceFeature.id ? sourceFeature : corroboratingFeature,
      findMany: async ({ where }) => [{ id: `parent-${where.datasetId}`, sourceFeatureId: `parent-source-${where.datasetId}` }],
    },
    state: { findMany: async () => [] },
    lGA: { findUnique: async () => ({ id: "lga-foreign", name: "Foreign LGA", state: foreignState }) },
  };
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient: { $transaction: async callback => callback(tx) }, digestCanonicalSnapshot });
  await assert.rejects(
    service.review({
      actorUserId: "admin-1",
      level: "LGA",
      input: {
        ...baseInput,
        stateId: undefined,
        lgaId: "lga-foreign",
        featureId: sourceFeature.id,
        corroboratingFeatureId: corroboratingFeature.id,
      },
    }),
    error => error.code === "CANONICAL_LGA_OUTSIDE_NIGERIA" && error.statusCode === 409,
  );
});
