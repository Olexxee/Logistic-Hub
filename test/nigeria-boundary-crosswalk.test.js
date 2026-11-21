import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryCrosswalkReport } from "../src/modules/geography/nigeria-boundary-crosswalk.js";

const manifest = { dataset: "GRID3 Nigeria", files: { states: { sha256: "state-hash" }, lgas: { sha256: "lga-hash" } } };
const canonicalSource = { name: "Nigeria Administrative Divisions Dataset", version: "2026.06" };
const canonicalGeography = [{ sourceId: "NG001", code: "NG-AB", name: "Abia", lgas: [{ sourceId: "NG001001", code: "NG001001", name: "Aba North" }] }];
const states = { type: "FeatureCollection", features: [{ properties: { uniq_id: "S1", statecode: "01", statename: "Abia" }, geometry: {} }] };
const lgas = { type: "FeatureCollection", features: [{ properties: { uniq_id: "L1", lgacode: "001", statecode: "01", lganame: "Aba North" }, geometry: {} }] };
const sourceVersion = "state-hash-lga-hash";
const crosswalk = {
  schemaVersion: 1,
  source: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion },
  canonical: { version: "2026.06" },
  mappings: [
    { level: "STATE", sourceFeatureId: "S1", sourceCode: "01", canonicalSourceId: "NG001", canonicalCode: "NG-AB", evidence: { sourceUrl: "https://example.org/crosswalk", reference: "table row 1", retrievedAt: "2026-11-21", method: "documented-code-crosswalk" } },
    { level: "LGA", sourceFeatureId: "L1", sourceCode: "001", canonicalSourceId: "NG001001", canonicalCode: "NG001001", evidence: { sourceUrl: "https://example.org/crosswalk", reference: "table row 2", retrievedAt: "2026-11-21", method: "documented-code-crosswalk" } },
  ],
};
const options = { states, lgas, manifest, canonicalGeography, canonicalSource, crosswalk, expected: { states: 1, lgas: 1 } };

test("does not infer identity from matching names when explicit crosswalk is absent", () => {
  const report = buildNigeriaBoundaryCrosswalkReport({ ...options, crosswalk: { ...crosswalk, mappings: [] } });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.equal(report.counts.unresolvedStates, 1);
  assert.equal(report.counts.unresolvedLgas, 1);
  assert.equal(report.rows[0].canonicalSourceId, null);
  assert.equal(report.safety.namesUsedAsIdentityKeys, false);
});

test("accepts explicit evidence-backed crosswalk as a review candidate, never as approved", () => {
  const report = buildNigeriaBoundaryCrosswalkReport(options);
  assert.equal(report.outcome, "READY_FOR_HUMAN_REVIEW");
  assert.equal(report.counts.mappedStates, 1);
  assert.equal(report.counts.mappedLgas, 1);
  assert.equal(report.safety.mappingsApproved, false);
  assert.equal(report.safety.databaseMutationPerformed, false);
});

test("rejects a mismatched source dataset version", () => {
  const report = buildNigeriaBoundaryCrosswalkReport({ ...options, crosswalk: { ...crosswalk, source: { ...crosswalk.source, sourceVersion: "old-version" } } });
  assert.ok(report.findings.some(item => item.code === "CROSSWALK_DATASET_VERSION_MISMATCH"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects duplicate canonical targets", () => {
  const duplicate = { ...crosswalk.mappings[1], sourceFeatureId: "L2" };
  const report = buildNigeriaBoundaryCrosswalkReport({ ...options, crosswalk: { ...crosswalk, mappings: [...crosswalk.mappings, duplicate] } });
  assert.ok(report.findings.some(item => item.code === "DUPLICATE_CANONICAL_TARGET"));
});

test("rejects an LGA mapped under a canonical state different from its GRID3 parent", () => {
  const wrongCanonical = [{ ...canonicalGeography[0], sourceId: "NG999", code: "NG-ZZ", name: "Other", lgas: [{ sourceId: "NG001001", code: "NG001001", name: "Aba North" }] }];
  const wrongCrosswalk = { ...crosswalk, mappings: crosswalk.mappings.map(row => row.level === "STATE" ? { ...row, canonicalSourceId: "NG999", canonicalCode: "NG-ZZ" } : row) };
  const report = buildNigeriaBoundaryCrosswalkReport({ ...options, canonicalGeography: wrongCanonical, crosswalk: wrongCrosswalk });
  assert.ok(report.findings.some(item => item.code === "CANONICAL_PARENT_STATE_MISMATCH"));
});
