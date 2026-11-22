import { auditNigeriaCrosswalkCandidateDraft } from "./nigeria-crosswalk-candidate-audit.js";

const REPORT_TYPE = "NIGERIA_GRID3_CROSSWALK_EVIDENCE_REGISTER";
const REQUIRED_SUPPORT = Object.freeze({
  STATE: ["IDENTITY"],
  LGA: ["IDENTITY", "PARENT_STATE"],
});

const finding = (code, details = {}) => ({ code, ...details });

export function buildNigeriaCrosswalkEvidenceRegister(candidateDraft) {
  const audit = auditNigeriaCrosswalkCandidateDraft(candidateDraft);
  if (audit.findings.length) {
    return {
      reportType: REPORT_TYPE,
      schemaVersion: 1,
      outcome: "CANDIDATE_DRAFT_REJECTED",
      counts: { candidates: 0, findings: audit.findings.length },
      entries: [],
      findings: audit.findings,
      safety: { identityVerified: false, approvalGranted: false, databaseMutationPerformed: false },
    };
  }

  const entries = candidateDraft.candidates.map(candidate => ({
    reviewKey: `${candidate.level}:${candidate.sourceFeatureId}`,
    level: candidate.level,
    source: {
      featureId: candidate.sourceFeatureId,
      code: candidate.sourceCode,
      name: candidate.sourceName,
      parentStateFeatureId: candidate.sourceParentStateFeatureId ?? null,
      parentStateCode: candidate.sourceParentStateCode ?? null,
    },
    proposedCanonical: {
      sourceId: candidate.candidateCanonicalSourceId,
      code: candidate.candidateCanonicalCode,
      name: candidate.candidateCanonicalName,
      databaseId: candidate.candidateCanonicalDatabaseId,
      parentStateSourceId: candidate.candidateCanonicalStateSourceId ?? null,
      parentStateCode: candidate.candidateCanonicalStateCode ?? null,
      parentStateDatabaseId: candidate.candidateCanonicalStateDatabaseId ?? null,
    },
    candidateBasis: candidate.candidateBasis ?? null,
    requiredEvidenceSupports: REQUIRED_SUPPORT[candidate.level],
    evidence: [],
    evidenceStatus: "PENDING",
    identityVerified: false,
    approvalEligible: false,
    reviewer: null,
    reviewedAt: null,
    reviewerRationale: null,
  }));

  return {
    reportType: REPORT_TYPE,
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: candidateDraft.source,
    canonical: candidateDraft.canonical ?? null,
    canonicalDatabaseSnapshot: candidateDraft.canonicalDatabaseSnapshot ?? null,
    outcome: "EVIDENCE_REGISTER_READY_FOR_HUMAN_RESEARCH",
    counts: {
      states: entries.filter(entry => entry.level === "STATE").length,
      lgas: entries.filter(entry => entry.level === "LGA").length,
      total: entries.length,
      pendingEvidence: entries.length,
      evidenceReadyPendingHumanDecision: 0,
    },
    entries,
    findings: [],
    safety: {
      candidateDraftOnly: true,
      identityVerified: false,
      approvalGranted: false,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      note: "This is an evidence-collection register. Recording sources does not verify identity or approve a crosswalk mapping.",
    },
  };
}

export function validateNigeriaCrosswalkEvidenceRegister(register) {
  const findings = [];
  const entries = Array.isArray(register?.entries) ? register.entries : [];
  if (register?.reportType !== REPORT_TYPE) findings.push(finding("EVIDENCE_REGISTER_REPORT_TYPE_INVALID"));
  if (register?.schemaVersion !== 1) findings.push(finding("EVIDENCE_REGISTER_SCHEMA_VERSION_UNSUPPORTED"));
  if (entries.length !== 811) findings.push(finding("EVIDENCE_REGISTER_COUNT_INVALID", { expected: 811, actual: entries.length }));

  const keys = new Set();
  const targets = new Set();
  let ready = 0;
  for (const entry of entries) {
    const key = `${entry.level}:${entry.source?.featureId}`;
    const target = `${entry.level}:${entry.proposedCanonical?.sourceId}`;
    if (!entry.source?.featureId || keys.has(key)) findings.push(finding("EVIDENCE_REGISTER_SOURCE_KEY_INVALID_OR_DUPLICATE", { reviewKey: key }));
    keys.add(key);
    if (!entry.proposedCanonical?.sourceId || targets.has(target)) findings.push(finding("EVIDENCE_REGISTER_TARGET_INVALID_OR_DUPLICATE", { reviewKey: key }));
    targets.add(target);

    if (entry.identityVerified !== false || entry.approvalEligible !== false) {
      findings.push(finding("EVIDENCE_REGISTER_CANNOT_ASSERT_VERIFICATION_OR_APPROVAL", { reviewKey: key }));
    }
    if (!Array.isArray(entry.evidence) || !Array.isArray(entry.requiredEvidenceSupports)) {
      findings.push(finding("EVIDENCE_REGISTER_EVIDENCE_FIELDS_INVALID", { reviewKey: key }));
      continue;
    }
    if (entry.evidence.length === 0 && entry.evidenceStatus === "PENDING") continue;
    if (entry.evidence.length === 0 && entry.evidenceStatus !== "PENDING") {
      findings.push(finding("EVIDENCE_STATUS_REQUIRES_EVIDENCE", { reviewKey: key }));
      continue;
    }

    const validEvidence = entry.evidence.filter(item =>
      item && typeof item.title === "string" && item.title.trim() &&
      typeof item.publisher === "string" && item.publisher.trim() &&
      typeof item.url === "string" && /^https:\/\//i.test(item.url) &&
      typeof item.evidenceType === "string" && item.evidenceType.trim() &&
      Array.isArray(item.supports) && item.supports.length > 0 &&
      typeof item.relevanceRationale === "string" && item.relevanceRationale.trim(),
    );
    if (validEvidence.length !== entry.evidence.length) {
      findings.push(finding("EVIDENCE_ENTRY_INCOMPLETE", { reviewKey: key }));
      continue;
    }

    const supports = new Set(validEvidence.flatMap(item => item.supports));
    const publishers = new Set(validEvidence.map(item => item.publisher.trim().toLowerCase()));
    const required = REQUIRED_SUPPORT[entry.level] ?? [];
    const missingSupport = required.filter(value => !supports.has(value));
    if (missingSupport.length) {
      findings.push(finding("REQUIRED_EVIDENCE_SUPPORT_MISSING", { reviewKey: key, missingSupport }));
    } else if (entry.level === "LGA" && publishers.size < 2) {
      findings.push(finding("LGA_INDEPENDENT_PUBLISHER_COUNT_INSUFFICIENT", { reviewKey: key, actual: publishers.size, expected: 2 }));
    } else {
      ready += 1;
    }
    if (entry.evidenceStatus !== "PENDING" && entry.evidenceStatus !== "RECORDED_PENDING_HUMAN_DECISION") {
      findings.push(finding("EVIDENCE_REGISTER_STATUS_INVALID", { reviewKey: key, status: entry.evidenceStatus }));
    }
  }

  const safety = register?.safety ?? {};
  for (const [key, expected] of Object.entries({
    identityVerified: false,
    approvalGranted: false,
    databaseMutationPerformed: false,
    canonicalRecordsModified: false,
    serviceZonesModified: false,
  })) {
    if (safety[key] !== expected) findings.push(finding("EVIDENCE_REGISTER_SAFETY_FLAG_INVALID", { flag: key, expected, actual: safety[key] ?? null }));
  }

  return {
    reportType: "NIGERIA_GRID3_CROSSWALK_EVIDENCE_REGISTER_VALIDATION",
    schemaVersion: 1,
    outcome: findings.length ? "EVIDENCE_REGISTER_REVIEW_REQUIRED" : "EVIDENCE_REGISTER_STRUCTURE_VALID",
    identityVerified: false,
    approvalGranted: false,
    counts: { entries: entries.length, evidenceReadyPendingHumanDecision: ready, findings: findings.length },
    findings,
    limitations: [
      "Evidence completeness checks do not establish source authority, factual correctness, legal effect, or geographic identity.",
      "Publisher names and evidence URLs require independent human assessment.",
      "A ready entry remains pending a separate human identity decision and controlled mapping approval.",
    ],
  };
}

export { REQUIRED_SUPPORT };
