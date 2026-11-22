import test from "node:test";
import assert from "node:assert/strict";
import {
  auditNigeriaCrosswalkCandidateDraft,
  EXPECTED_SOURCE_HASHES,
} from "../src/modules/geography/nigeria-crosswalk-candidate-audit.js";

function makeReport() {
  const states = Array.from({ length: 37 }, (_, index) => ({
    level: "STATE",
    sourceFeatureId: `GRID3-STATE-${index + 1}`,
    sourceCode: `ST-${index + 1}`,
    sourceName: `State ${index + 1}`,
    candidateCanonicalSourceId: `CAN-STATE-${index + 1}`,
    candidateCanonicalCode: `NG-ST-${index + 1}`,
    candidateCanonicalName: `State ${index + 1}`,
    candidateCanonicalDatabaseId: `DB-STATE-${index + 1}`,
    candidateStatus: "PENDING_HUMAN_REVIEW",
    evidence: null,
    reviewer: null,
    reviewedAt: null,
    approvalEligible: false,
    evidenceRequired: ["Independent authoritative identity evidence"],
  }));

  const lgas = Array.from({ length: 774 }, (_, index) => {
    const parentIndex = index % 37;
    const parent = states[parentIndex];
    return {
      level: "LGA",
      sourceFeatureId: `GRID3-LGA-${index + 1}`,
      sourceCode: `LGA-${index + 1}`,
      sourceName: `LGA ${index + 1}`,
      sourceParentStateFeatureId: parent.sourceFeatureId,
      sourceParentStateCode: parent.sourceCode,
      candidateCanonicalSourceId: `CAN-LGA-${index + 1}`,
      candidateCanonicalCode: `NG-LGA-${index + 1}`,
      candidateCanonicalName: `LGA ${index + 1}`,
      candidateCanonicalDatabaseId: `DB-LGA-${index + 1}`,
      candidateCanonicalStateSourceId: parent.candidateCanonicalSourceId,
      candidateCanonicalStateCode: parent.candidateCanonicalCode,
      candidateCanonicalStateDatabaseId: parent.candidateCanonicalDatabaseId,
      candidateStatus: "PENDING_HUMAN_REVIEW",
      evidence: null,
      reviewer: null,
      reviewedAt: null,
      approvalEligible: false,
      evidenceRequired: ["Independent authoritative LGA identity evidence"],
    };
  });

  return {
    reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT",
    schemaVersion: 1,
    source: { hashes: EXPECTED_SOURCE_HASHES },
    counts: {
      stateCandidates: 37,
      lgaCandidates: 774,
      unresolvedLegacyLgas: 33,
      legacyRecoveryFindings: 33,
    },
    mappings: [],
    candidates: [...states, ...lgas],
    findings: [],
    safety: {
      candidateRowsOnly: true,
      approvedMappingsGenerated: false,
      crosswalkMappingsGenerated: false,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      namesUsedAsFinalIdentityKeys: false,
      evidenceInvented: false,
      sourceSnapshotValidated: true,
    },
  };
}

test("accepts a complete structurally consistent candidate draft without claiming identity verification", () => {
  const audit = auditNigeriaCrosswalkCandidateDraft(makeReport());
  assert.equal(audit.outcome, "STRUCTURE_VALIDATED_NOT_IDENTITY_VERIFIED");
  assert.equal(audit.identityVerified, false);
  assert.equal(audit.approvalGranted, false);
  assert.equal(audit.counts.totalCandidates, 811);
  assert.equal(audit.findings.length, 0);
});

test("rejects duplicate source feature candidates", () => {
  const report = makeReport();
  report.candidates[38].sourceFeatureId = report.candidates[37].sourceFeatureId;
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "DUPLICATE_SOURCE_FEATURE_CANDIDATE"));
});

test("rejects duplicate canonical targets", () => {
  const report = makeReport();
  report.candidates[38].candidateCanonicalSourceId = report.candidates[37].candidateCanonicalSourceId;
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "DUPLICATE_CANONICAL_TARGET"));
});

test("rejects an LGA candidate mapped under a different canonical parent State", () => {
  const report = makeReport();
  const lga = report.candidates.find(item => item.level === "LGA");
  lga.candidateCanonicalStateSourceId = "WRONG-STATE";
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "LGA_CANONICAL_PARENT_STATE_MISMATCH"));
});

test("rejects candidates that are no longer pending human review", () => {
  const report = makeReport();
  report.candidates[0].candidateStatus = "APPROVED";
  report.candidates[0].approvalEligible = true;
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "CANDIDATE_REVIEW_STATE_UNSAFE"));
});

test("rejects source snapshot drift and non-empty approved mappings", () => {
  const report = makeReport();
  report.source.hashes = { ...EXPECTED_SOURCE_HASHES, lgas: "different" };
  report.mappings = [{ sourceFeatureId: "GRID3-LGA-1" }];
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "SOURCE_HASH_MISMATCH"));
  assert.ok(audit.findings.some(item => item.code === "APPROVED_MAPPINGS_MUST_REMAIN_EMPTY"));
});

test("rejects an LGA whose GRID3 parent State code differs from its parent candidate", () => {
  const report = makeReport();
  const lga = report.candidates.find(item => item.level === "LGA");
  lga.sourceParentStateCode = "WRONG-SOURCE-STATE";
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  assert.ok(audit.findings.some(item => item.code === "LGA_CANONICAL_PARENT_STATE_MISMATCH"));
});
