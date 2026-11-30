import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNigeriaCrosswalkAdjudicationReview,
  renderNigeriaCrosswalkAdjudicationReviewMarkdown,
} from "../src/modules/geography/nigeria-crosswalk-adjudication-review.js";

const GRID3 = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const OCHA = "OCHA_NGA_COD_AB_V01";

function fixture() {
  const state = {
    schemaVersion: 1,
    level: "STATE",
    classification: "EXACT_NAME_AND_HIERARCHY",
    source: { datasetKey: GRID3, featureId: "g-state-1", code: "G01", name: "Example State" },
    corroboratingSource: { datasetKey: OCHA, featureId: "o-state-1", code: "NG001", name: "Example State" },
    canonical: { stateId: "canonical-state-1", stateName: "Example State", stateCode: "NG-OS" },
    nameVariants: [],
    spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.96, metric: "INTERSECTION_OVER_UNION" },
    evidence: [],
    decision: { status: "PENDING", reviewerUserId: null, reviewedAt: null, rationale: null },
  };
  const pairedLga = {
    schemaVersion: 1,
    level: "LGA",
    classification: "SPATIAL_CONFLICT",
    source: {
      datasetKey: GRID3, featureId: "g-lga-1", code: "G-L01", name: "Example LGA",
      parentFeatureId: "g-state-1", parentCode: "G01", parentName: "Example State",
    },
    corroboratingSource: {
      datasetKey: OCHA, featureId: "o-lga-1", code: "NG001001", name: "Example LGA",
      parentFeatureId: "o-state-1", parentCode: "NG001", parentName: "Example State",
    },
    canonical: { stateId: "canonical-state-1", stateCode: "NG-OS", parentStateId: "canonical-state-1", lgaId: "canonical-lga-1", lgaName: "Example LGA" },
    nameVariants: [],
    spatialAssessment: {
      status: "MATERIAL_DIVERGENCE", overlapRatio: 0.42,
      metric: "INTERSECTION_OVER_UNION", findingReference: "spatial-audit:example",
      rationale: "Material geometry divergence requires review.",
    },
    evidence: [],
    decision: { status: "PENDING", reviewerUserId: null, reviewedAt: null, rationale: null },
    researchNotes: { reciprocalSpatialCandidate: null, spatialCandidate: null },
  };
  const ochaOnlyLga = {
    schemaVersion: 1,
    level: "LGA",
    classification: "UNRESOLVED_IDENTITY",
    source: {
      datasetKey: OCHA, featureId: "o-lga-2", code: "NG001002", name: "Unmatched LGA",
      parentFeatureId: "o-state-1", parentCode: "NG001", parentName: "Example State",
    },
    canonical: {},
    nameVariants: [],
    spatialAssessment: { status: "NOT_COMPARABLE", rationale: "No unique counterpart." },
    evidence: [],
    decision: { status: "PENDING", reviewerUserId: null, reviewedAt: null, rationale: null },
    researchNotes: {
      spatialCandidate: { grid3Name: "Possible lead", iou: 0.31 },
      noCounterpartAsserted: true,
    },
  };
  return {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    generatedAt: "2026-11-22T00:00:00.000Z",
    entries: [state, pairedLga, ochaOnlyLga],
    safety: {
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      mappingsPersisted: false,
      mappingsApproved: false,
      identityVerified: false,
      approvalGranted: false,
    },
  };
}

test("builds a prioritized review plan without changing pending decisions", () => {
  const report = buildNigeriaCrosswalkAdjudicationReview(fixture(), {
    expectedInventory: { [GRID3]: 2, [OCHA]: 3 },
  });
  assert.equal(report.outcome, "PENDING_HUMAN_ADJUDICATION");
  assert.equal(report.counts.decisions, 3);
  assert.equal(report.counts.pending, 3);
  assert.equal(report.counts.approved, 0);
  assert.equal(report.counts.queues.STATE_FOUNDATION, 1);
  assert.equal(report.counts.queues.MATERIAL_SPATIAL_DIVERGENCE, 1);
  assert.equal(report.counts.queues.UNMATCHED_WITH_SPATIAL_LEAD, 1);
  assert.deepEqual(report.items.map(item => item.priority), [1, 3, 4]);
  assert.ok(report.items.every(item => item.guardrails.approvalAllowedByThisReport === false));
  assert.equal(report.safety.databaseMutationPerformed, false);
});

test("keeps unmatched spatial candidates diagnostic and one-sided", () => {
  const report = buildNigeriaCrosswalkAdjudicationReview(fixture(), {
    expectedInventory: { [GRID3]: 2, [OCHA]: 3 },
  });
  const item = report.items.find(record => record.queue === "UNMATCHED_WITH_SPATIAL_LEAD");
  assert.ok(item);
  assert.equal(item.corroboratingSource, null);
  assert.equal(item.guardrails.spatialCandidateIsNotCounterpart, true);
  assert.equal(item.classification, "UNRESOLVED_IDENTITY");
});

test("rejects a register with structural findings", () => {
  const register = fixture();
  register.entries[1].source.parentCode = "WRONG";
  assert.throws(
    () => buildNigeriaCrosswalkAdjudicationReview(register, { expectedInventory: { [GRID3]: 2, [OCHA]: 3 } }),
    /failed validation/,
  );
});

test("rejects approved or otherwise finalized decisions in the initial review-plan generator", () => {
  const register = fixture();
  register.entries[0].decision.status = "APPROVED";
  assert.throws(
    () => buildNigeriaCrosswalkAdjudicationReview(register, { expectedInventory: { [GRID3]: 2, [OCHA]: 3 } }),
    /every adjudication decision to remain PENDING/,
  );
});

test("renders a readable markdown worklist with per-record review requirements", () => {
  const report = buildNigeriaCrosswalkAdjudicationReview(fixture(), {
    expectedInventory: { [GRID3]: 2, [OCHA]: 3 },
  });
  const markdown = renderNigeriaCrosswalkAdjudicationReviewMarkdown(report);
  assert.match(markdown, /## Review queues/);
  assert.match(markdown, /Possible label inversion|Material spatial divergence/);
  assert.match(markdown, /Required review:/);
  assert.match(markdown, /Name and hierarchy matches are research leads/);
});

test("builds a 31-record Osun worklist with source geometry, identity and conflict evidence", () => {
  const register = fixture();
  const state = register.entries[0];
  state.source = { ...state.source, code: "OS", geometrySha256: "a".repeat(64) };
  state.canonical = { ...state.canonical, stateCode: "NG-OS" };
  const osunLgas = Array.from({ length: 30 }, (_, index) => ({
    ...register.entries[1],
    source: {
      ...register.entries[1].source,
      featureId: `grid3-osun-${index + 1}`,
      code: `300${String(index + 1).padStart(2, "0")}`,
      name: `Osun LGA ${index + 1}`,
      parentCode: "OS",
      parentName: "Osun",
      geometrySha256: `${String(index + 1).padStart(2, "0")}`.repeat(32),
    },
    corroboratingSource: {
      ...register.entries[1].corroboratingSource,
      featureId: `ocha-osun-${index + 1}`,
      name: `Osun LGA ${index + 1}`,
      geometrySha256: "b".repeat(64),
    },
    canonical: {
      stateId: "canonical-state-1",
      stateCode: "NG-OS",
      parentStateId: "canonical-state-1",
      lgaId: `canonical-lga-${index + 1}`,
      lgaName: `Osun LGA ${index + 1}`,
    },
    researchNotes: { pairingBasis: "NORMALIZED_PARENT_STATE_AND_LGA_NAME" },
  }));
  register.entries = [state, ...osunLgas];
  const report = buildNigeriaCrosswalkAdjudicationReview(register, {
    expectedInventory: { [GRID3]: 31, [OCHA]: 31 },
    stateCode: "NG-OS",
  });
  assert.equal(report.scope.stateCode, "NG-OS");
  assert.equal(report.counts.decisions, 31);
  assert.equal(report.counts.states, 1);
  assert.equal(report.counts.lgas, 30);
  assert.ok(report.items.every(item => item.status === "PENDING"));
  assert.ok(report.items.every(item => item.candidateConfidence === "NOT_SCORED"));
  assert.ok(report.items.every(item => item.source.geometrySha256));
  assert.ok(report.items.every(item => item.evidenceReferences.sourceFeatureIds.length >= 1));
  assert.equal(report.safety.mappingsApproved, false);
});

test("rejects scoped adjudication for a State outside the Osun rollout", () => {
  assert.throws(
    () => buildNigeriaCrosswalkAdjudicationReview(fixture(), {
      expectedInventory: { [GRID3]: 2, [OCHA]: 3 },
      stateCode: "NG-LA",
    }),
    /restricted to Osun/,
  );
});
