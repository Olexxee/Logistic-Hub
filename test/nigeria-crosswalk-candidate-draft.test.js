import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaCrosswalkCandidateDraft } from "../src/modules/geography/nigeria-crosswalk-candidate-draft.js";

const hashes = {
  states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
  lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
};
const canonicalGeography = [{
  sourceId: "NG001", code: "NG-AB", name: "Abia",
  lgas: [
    { sourceId: "NG001001", code: "NG001001", name: "Aba North" },
    { sourceId: "NG001002", code: "NG001002", name: "Aba South" },
  ],
}];
const canonicalSource = { name: "Nigeria Administrative Divisions Dataset", version: "2026.06" };
const legacyRecovery = {
  reportType: "NIGERIA_GRID3_LEGACY_COMPARISON_RECOVERY",
  source: { hashes },
  canonicalSnapshot: { sha256: "canonical-snapshot" },
  counts: { canonicalStates: 37, canonicalLgas: 774, unresolvedSourceStates: 0, unresolvedSourceLgas: 1 },
  findings: [{ code: "UNMATCHED_LGA_NAME" }],
  rows: [
    { level: "STATE", sourceFeatureId: "S1", sourceCode: "01", sourceName: "Abia", canonicalRecordId: "DB-ST-1", canonicalCode: "NG-AB", status: "LEGACY_NAME_MATCH_UNVERIFIED" },
    { level: "LGA", sourceFeatureId: "L1", sourceCode: "001", sourceName: "Aba North", sourceParentFeatureId: "S1", sourceParentCode: "01", canonicalRecordId: "DB-LGA-1", canonicalParentStateId: "DB-ST-1", canonicalCode: "NG001001", status: "LEGACY_NAME_MATCH_UNVERIFIED" },
    { level: "LGA", sourceFeatureId: "L2", sourceCode: "002", sourceName: "Unknown", sourceParentFeatureId: "S1", sourceParentCode: "01", status: "UNRESOLVED" },
  ],
};
const gapReview = {
  reportType: "GRID3_LGA_GAP_REVIEW_PROPOSALS",
  source: { stateSha256: hashes.states, lgaSha256: hashes.lgas },
  canonicalDatabaseSnapshot: { states: 37, lgas: 774, sha256: "database-snapshot" },
  counts: { unresolvedHistoricNames: 9 },
  findings: [],
  proposals: [{
    sourceFeatureId: "L3", sourceCode: "003", sourceLgaName: "Aba South",
    sourceParentFeatureId: "S1", sourceParentStateCode: "01",
    canonicalState: { sourceId: "NG001", code: "NG-AB", databaseId: "DB-ST-1" },
    canonicalLga: { sourceId: "NG001002", code: "NG001002", name: "Aba South", databaseId: "DB-LGA-2" },
    candidateBasis: "CURATED_RESEARCH_NAME_LEAD",
    evidenceRequired: ["Official identity evidence"],
  }],
};

test("combines legacy and curated gap leads into a candidate-only draft", () => {
  const report = buildNigeriaCrosswalkCandidateDraft({ legacyRecovery, gapReview, canonicalGeography, canonicalSource });
  assert.equal(report.outcome, "CANDIDATES_READY_FOR_HUMAN_REVIEW");
  assert.equal(report.counts.stateCandidates, 1);
  assert.equal(report.counts.lgaCandidates, 2);
  assert.equal(report.mappings.length, 0);
  assert.equal(report.candidates.every(row => row.candidateStatus === "PENDING_HUMAN_REVIEW"), true);
  assert.equal(report.candidates.every(row => row.approvalEligible === false && row.evidence === null), true);
  assert.equal(report.safety.approvedMappingsGenerated, false);
});

test("does not generate candidates when either report uses a different source snapshot", () => {
  const report = buildNigeriaCrosswalkCandidateDraft({
    legacyRecovery,
    gapReview: { ...gapReview, source: { ...gapReview.source, lgaSha256: "different" } },
    canonicalGeography,
    canonicalSource,
  });
  assert.equal(report.candidates.length, 0);
  assert.ok(report.findings.some(item => item.code === "GAP_REVIEW_SOURCE_HASH_MISMATCH"));
  assert.equal(report.safety.sourceSnapshotValidated, false);
});

test("keeps duplicate source or canonical candidates visible as findings", () => {
  const report = buildNigeriaCrosswalkCandidateDraft({
    legacyRecovery: {
      ...legacyRecovery,
      rows: [
        ...legacyRecovery.rows,
        { ...legacyRecovery.rows[1], sourceFeatureId: "L9" },
      ],
    },
    gapReview: { ...gapReview, proposals: [] },
    canonicalGeography,
    canonicalSource,
  });
  assert.ok(report.findings.some(item => item.code === "DUPLICATE_CANONICAL_CANDIDATE_TARGET"));
});
