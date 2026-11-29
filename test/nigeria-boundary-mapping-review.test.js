import test from "node:test";
import assert from "node:assert/strict";
import { nigeriaBoundaryMappingReviewSchema } from "../src/modules/geography/nigeria-boundary-mapping-review.validator.js";
import { createNigeriaBoundaryMappingReviewService } from "../src/modules/geography/nigeria-boundary-mapping-review.service.js";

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
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient });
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
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient });
  await assert.rejects(
    service.review({ actorUserId: "reviewer-1", level: "COUNTRY", input: baseInput }),
    error => error.code === "MAPPING_LEVEL_INVALID",
  );
  assert.equal(transactionStarted, false);
});
