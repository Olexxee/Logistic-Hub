import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNigeriaCrosswalkEvidenceRegister,
  validateNigeriaCrosswalkEvidenceRegister,
} from "../src/modules/geography/nigeria-crosswalk-evidence-register.js";
import { EXPECTED_SOURCE_HASHES } from "../src/modules/geography/nigeria-crosswalk-candidate-audit.js";

function makeDraft() {
  const states = Array.from({ length: 37 }, (_, index) => ({
    level: "STATE", sourceFeatureId: `S-${index}`, sourceCode: `SC-${index}`, sourceName: `State ${index}`,
    candidateCanonicalSourceId: `CS-${index}`, candidateCanonicalCode: `CC-${index}`, candidateCanonicalName: `State ${index}`,
    candidateCanonicalDatabaseId: `SD-${index}`, candidateStatus: "PENDING_HUMAN_REVIEW", evidence: null,
    reviewer: null, reviewedAt: null, approvalEligible: false, evidenceRequired: ["Official identity source"],
  }));
  const lgas = Array.from({ length: 774 }, (_, index) => {
    const parent = states[index % states.length];
    return {
      level: "LGA", sourceFeatureId: `L-${index}`, sourceCode: `LC-${index}`, sourceName: `LGA ${index}`,
      sourceParentStateFeatureId: parent.sourceFeatureId, sourceParentStateCode: parent.sourceCode,
      candidateCanonicalSourceId: `CL-${index}`, candidateCanonicalCode: `CLC-${index}`,
      candidateCanonicalName: `LGA ${index}`, candidateCanonicalDatabaseId: `LD-${index}`,
      candidateCanonicalStateSourceId: parent.candidateCanonicalSourceId,
      candidateCanonicalStateCode: parent.candidateCanonicalCode,
      candidateCanonicalStateDatabaseId: parent.candidateCanonicalDatabaseId,
      candidateStatus: "PENDING_HUMAN_REVIEW", evidence: null, reviewer: null, reviewedAt: null,
      approvalEligible: false, evidenceRequired: ["Official LGA identity source", "Parent State evidence"],
    };
  });
  return {
    reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT", schemaVersion: 1,
    source: { hashes: EXPECTED_SOURCE_HASHES }, counts: { stateCandidates: 37, lgaCandidates: 774 },
    mappings: [], findings: [], candidates: [...states, ...lgas],
    safety: { candidateRowsOnly: true, approvedMappingsGenerated: false, crosswalkMappingsGenerated: false,
      databaseMutationPerformed: false, canonicalRecordsModified: false, serviceZonesModified: false,
      namesUsedAsFinalIdentityKeys: false, evidenceInvented: false, sourceSnapshotValidated: true },
  };
}

test("creates an 811-entry blank evidence register without approving candidates", () => {
  const register = buildNigeriaCrosswalkEvidenceRegister(makeDraft());
  assert.equal(register.outcome, "EVIDENCE_REGISTER_READY_FOR_HUMAN_RESEARCH");
  assert.equal(register.entries.length, 811);
  assert.equal(register.counts.states, 37);
  assert.equal(register.counts.lgas, 774);
  assert.ok(register.entries.every(entry => entry.evidence.length === 0 && entry.identityVerified === false && entry.approvalEligible === false));
  const validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.equal(validation.outcome, "EVIDENCE_REGISTER_STRUCTURE_VALID");
  assert.equal(validation.counts.evidenceReadyPendingHumanDecision, 0);
  assert.equal(validation.findings.length, 0);
});

test("rejects structurally invalid candidate drafts", () => {
  const draft = makeDraft();
  draft.candidates[0].candidateCanonicalSourceId = draft.candidates[1].candidateCanonicalSourceId;
  const register = buildNigeriaCrosswalkEvidenceRegister(draft);
  assert.equal(register.outcome, "CANDIDATE_DRAFT_REJECTED");
  assert.equal(register.entries.length, 0);
});

test("accepts evidence completeness but does not claim identity verification", () => {
  const register = buildNigeriaCrosswalkEvidenceRegister(makeDraft());
  const state = register.entries.find(entry => entry.level === "STATE");
  state.evidence = [{
    title: "State schedule", publisher: "Official publisher", url: "https://example.gov.ng/schedule",
    evidenceType: "STATUTORY_LIST", supports: ["IDENTITY"], relevanceRationale: "Lists the State identity.",
  }];
  state.evidenceStatus = "RECORDED_PENDING_HUMAN_DECISION";
  const validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.equal(validation.identityVerified, false);
  assert.equal(validation.approvalGranted, false);
  assert.equal(validation.counts.evidenceReadyPendingHumanDecision, 1);
});

test("requires identity and parent-State support from two publishers for LGA entries", () => {
  const register = buildNigeriaCrosswalkEvidenceRegister(makeDraft());
  const lga = register.entries.find(entry => entry.level === "LGA");
  lga.evidence = [{
    title: "LGA schedule", publisher: "Publisher A", url: "https://a.gov.ng/lga",
    evidenceType: "OFFICIAL_LIST", supports: ["IDENTITY"], relevanceRationale: "Lists the LGA.",
  }];
  lga.evidenceStatus = "RECORDED_PENDING_HUMAN_DECISION";
  let validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.ok(validation.findings.some(item => item.code === "REQUIRED_EVIDENCE_SUPPORT_MISSING"));
  lga.evidence.push({
    title: "Administrative hierarchy", publisher: "Publisher B", url: "https://b.gov.ng/hierarchy",
    evidenceType: "OFFICIAL_HIERARCHY", supports: ["PARENT_STATE"], relevanceRationale: "Confirms the parent State.",
  });
  validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.equal(validation.counts.evidenceReadyPendingHumanDecision, 1);
  assert.equal(validation.findings.length, 0);
});

test("rejects non-HTTPS and incomplete evidence", () => {
  const register = buildNigeriaCrosswalkEvidenceRegister(makeDraft());
  const state = register.entries.find(entry => entry.level === "STATE");
  state.evidence = [{ title: "Bad source", publisher: "Publisher", url: "http://example.com", evidenceType: "LIST", supports: ["IDENTITY"], relevanceRationale: "Relevant." }];
  const validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.ok(validation.findings.some(item => item.code === "EVIDENCE_ENTRY_INCOMPLETE"));
});

test("rejects attempts to mark an entry verified or approved", () => {
  const register = buildNigeriaCrosswalkEvidenceRegister(makeDraft());
  register.entries[0].identityVerified = true;
  register.entries[0].approvalEligible = true;
  const validation = validateNigeriaCrosswalkEvidenceRegister(register);
  assert.ok(validation.findings.some(item => item.code === "EVIDENCE_REGISTER_CANNOT_ASSERT_VERIFICATION_OR_APPROVAL"));
});


test("CLI writes parseable JSON evidence and validation artifacts", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "nigeria-crosswalk-evidence-"));
  const inputPath = resolve(directory, "candidate-draft.json");
  const outputPath = resolve(directory, "evidence-register.json");
  const validationPath = resolve(directory, "validation.json");
  const scriptPath = fileURLToPath(new URL("../scripts/build-nigeria-crosswalk-evidence-register.js", import.meta.url));

  try {
    await writeFile(inputPath, JSON.stringify(makeDraft()), "utf8");
    const result = spawnSync(process.execPath, [
      scriptPath,
      "--input=" + inputPath,
      "--output=" + outputPath,
      "--validation=" + validationPath,
    ], { cwd: process.cwd(), encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    const register = JSON.parse(await readFile(outputPath, "utf8"));
    const validation = JSON.parse(await readFile(validationPath, "utf8"));
    assert.equal(register.outcome, "EVIDENCE_REGISTER_READY_FOR_HUMAN_RESEARCH");
    assert.equal(register.entries.length, 811);
    assert.equal(validation.outcome, "EVIDENCE_REGISTER_STRUCTURE_VALID");
    assert.equal(validation.counts.findings, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
