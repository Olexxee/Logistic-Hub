import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryIdentityMappingReport } from "../src/modules/geography/nigeria-boundary-identity-mapping.js";

const dataset = { id: "dataset-1", sourceKey: "GRID3", sourceVersion: "snapshot-1" };
const stateFeature = { id: "sf-1", datasetId: dataset.id, level: "STATE", sourceFeatureId: "state-src-1", sourceCode: "SRC-STATE-1" };
const lgaFeature = { id: "lf-1", datasetId: dataset.id, level: "LGA", sourceFeatureId: "lga-src-1", sourceCode: "SRC-LGA-1", parentSourceCode: "SRC-STATE-1" };
const state = { id: "state-1", code: "NG-XX", name: "Canonical State" };
const lga = { id: "lga-1", stateId: state.id, code: "NG001001", name: "Canonical LGA" };
const reviewed = { reviewStatus: "APPROVED", mappingMethod: "AUTHORITATIVE_CROSSWALK", evidence: { reference: "official-crosswalk.pdf" }, reviewedByUserId: "reviewer-1", reviewedAt: new Date("2026-11-21T00:00:00Z"), canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" };
const stateMapping = { id: "sm-1", datasetId: dataset.id, featureId: stateFeature.id, stateId: state.id, ...reviewed };
const lgaMapping = { id: "lm-1", datasetId: dataset.id, featureId: lgaFeature.id, stateId: state.id, lgaId: lga.id, ...reviewed };
const build = (overrides = {}) => buildNigeriaBoundaryIdentityMappingReport({
  dataset, features: [stateFeature, lgaFeature], stateMappings: [stateMapping], lgaMappings: [lgaMapping],
  canonicalStates: [state], canonicalLgas: [lga], expected: { states: 1, lgas: 1 },
  expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06", ...overrides,
});

test("approves a complete explicit mapping with consistent GRID3 and canonical parentage", () => {
  const report = build();
  assert.equal(report.outcome, "VERIFIED");
  assert.equal(report.counts.approvedStateMappings, 1);
  assert.equal(report.counts.approvedLgaMappings, 1);
  assert.equal(report.scope.databaseMutationPerformed, false);
});

test("fails closed when a source feature has no mapping", () => {
  const report = build({ stateMappings: [] });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some((finding) => finding.code === "STATE_MAPPING_MISSING"));
});

test("rejects duplicate source-feature and canonical mappings", () => {
  const report = build({ stateMappings: [stateMapping, { ...stateMapping, id: "sm-2" }] });
  assert.ok(report.findings.some((finding) => finding.code === "DUPLICATE_STATE_FEATURE_MAPPING"));
  assert.ok(report.findings.some((finding) => finding.code === "CANONICAL_STATE_MAPPED_MORE_THAN_ONCE"));
});

test("rejects mappings to the wrong feature level", () => {
  const report = build({ stateMappings: [{ ...stateMapping, featureId: lgaFeature.id }] });
  assert.ok(report.findings.some((finding) => finding.code === "STATE_MAPPING_FEATURE_INVALID"));
});

test("rejects a canonical LGA whose parent differs from the mapped State", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, stateId: "state-other" }] });
  assert.ok(report.findings.some((finding) => finding.code === "CANONICAL_LGA_PARENT_STATE_MISMATCH"));
});

test("rejects an LGA mapping inconsistent with its GRID3 parent State mapping", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, stateId: "state-other" }], canonicalLgas: [{ ...lga, stateId: "state-other" }] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_CANONICAL_PARENT_STATE_MISMATCH"));
});

test("rejected and pending mappings are not usable", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, reviewStatus: "REJECTED" }] });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some((finding) => finding.code === "LGA_MAPPING_NOT_APPROVED"));
});

test("rejects canonical snapshot drift", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2027.01" }] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_MAPPING_CANONICAL_SNAPSHOT_MISMATCH"));
});

test("does not infer a GRID3 parent State from names or ambiguous source codes", () => {
  const duplicateParent = { ...stateFeature, id: "sf-2" };
  const report = build({ features: [stateFeature, duplicateParent, lgaFeature] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_PARENT_STATE_SOURCE_AMBIGUOUS"));
});
