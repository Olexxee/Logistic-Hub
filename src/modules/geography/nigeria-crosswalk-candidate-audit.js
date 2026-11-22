const EXPECTED_SOURCE_HASHES = Object.freeze({
  states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
  lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
});

const EXPECTED_COUNTS = Object.freeze({ STATE: 37, LGA: 774 });

const finding = (code, details = {}) => ({ code, ...details });

export function auditNigeriaCrosswalkCandidateDraft(report) {
  const findings = [];
  const candidates = Array.isArray(report?.candidates) ? report.candidates : [];

  if (report?.reportType !== "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT") {
    findings.push(finding("CANDIDATE_DRAFT_REPORT_TYPE_INVALID"));
  }
  if (report?.schemaVersion !== 1) {
    findings.push(finding("CANDIDATE_DRAFT_SCHEMA_VERSION_UNSUPPORTED", {
      actual: report?.schemaVersion ?? null,
    }));
  }

  for (const level of ["states", "lgas"]) {
    if (report?.source?.hashes?.[level] !== EXPECTED_SOURCE_HASHES[level]) {
      findings.push(finding("SOURCE_HASH_MISMATCH", {
        level,
        expected: EXPECTED_SOURCE_HASHES[level],
        actual: report?.source?.hashes?.[level] ?? null,
      }));
    }
  }

  const byLevel = {
    STATE: candidates.filter(row => row.level === "STATE"),
    LGA: candidates.filter(row => row.level === "LGA"),
  };

  for (const [level, expected] of Object.entries(EXPECTED_COUNTS)) {
    const actual = byLevel[level].length;
    if (actual !== expected) {
      findings.push(finding("CANDIDATE_LEVEL_COUNT_MISMATCH", { level, expected, actual }));
    }
    if (report?.counts?.[level === "STATE" ? "stateCandidates" : "lgaCandidates"] !== actual) {
      findings.push(finding("REPORTED_CANDIDATE_COUNT_MISMATCH", {
        level,
        actual,
        reported: report?.counts?.[level === "STATE" ? "stateCandidates" : "lgaCandidates"] ?? null,
      }));
    }
  }

  if (!Array.isArray(report?.mappings) || report.mappings.length !== 0) {
    findings.push(finding("APPROVED_MAPPINGS_MUST_REMAIN_EMPTY", {
      actual: Array.isArray(report?.mappings) ? report.mappings.length : null,
    }));
  }
  if (!Array.isArray(report?.findings) || report.findings.length !== 0) {
    findings.push(finding("CANDIDATE_GENERATOR_FINDINGS_PRESENT", {
      actual: Array.isArray(report?.findings) ? report.findings.length : null,
    }));
  }

  const sourceKeys = new Set();
  const targetKeys = new Set();
  for (const candidate of candidates) {
    if (!["STATE", "LGA"].includes(candidate.level)) {
      findings.push(finding("CANDIDATE_LEVEL_INVALID", {
        sourceFeatureId: candidate.sourceFeatureId ?? null,
        level: candidate.level ?? null,
      }));
      continue;
    }
    const sourceKey = `${candidate.level}:${candidate.sourceFeatureId}`;
    const targetKey = `${candidate.level}:${candidate.candidateCanonicalSourceId}`;

    if (!candidate.sourceFeatureId || !candidate.sourceCode || !candidate.sourceName) {
      findings.push(finding("SOURCE_IDENTITY_INCOMPLETE", {
        level: candidate.level ?? null,
        sourceFeatureId: candidate.sourceFeatureId ?? null,
      }));
    } else if (sourceKeys.has(sourceKey)) {
      findings.push(finding("DUPLICATE_SOURCE_FEATURE_CANDIDATE", {
        level: candidate.level,
        sourceFeatureId: candidate.sourceFeatureId,
      }));
    }
    sourceKeys.add(sourceKey);

    if (!candidate.candidateCanonicalSourceId || !candidate.candidateCanonicalCode ||
        !candidate.candidateCanonicalName || !candidate.candidateCanonicalDatabaseId) {
      findings.push(finding("CANONICAL_IDENTITY_INCOMPLETE", {
        level: candidate.level ?? null,
        sourceFeatureId: candidate.sourceFeatureId ?? null,
      }));
    } else if (targetKeys.has(targetKey)) {
      findings.push(finding("DUPLICATE_CANONICAL_TARGET", {
        level: candidate.level,
        canonicalSourceId: candidate.candidateCanonicalSourceId,
      }));
    }
    targetKeys.add(targetKey);

    if (candidate.candidateStatus !== "PENDING_HUMAN_REVIEW" ||
        candidate.evidence !== null ||
        candidate.reviewer !== null ||
        candidate.reviewedAt !== null ||
        candidate.approvalEligible !== false) {
      findings.push(finding("CANDIDATE_REVIEW_STATE_UNSAFE", {
        level: candidate.level ?? null,
        sourceFeatureId: candidate.sourceFeatureId ?? null,
      }));
    }

    if (!Array.isArray(candidate.evidenceRequired) || candidate.evidenceRequired.length === 0) {
      findings.push(finding("REQUIRED_EVIDENCE_NOT_DECLARED", {
        level: candidate.level ?? null,
        sourceFeatureId: candidate.sourceFeatureId ?? null,
      }));
    }

    if (candidate.level === "LGA" &&
        (!candidate.sourceParentStateFeatureId ||
         !candidate.sourceParentStateCode ||
         !candidate.candidateCanonicalStateSourceId ||
         !candidate.candidateCanonicalStateCode ||
         !candidate.candidateCanonicalStateDatabaseId)) {
      findings.push(finding("LGA_PARENT_STATE_IDENTITY_INCOMPLETE", {
        sourceFeatureId: candidate.sourceFeatureId ?? null,
      }));
    }
  }

  const stateBySourceFeatureId = new Map(
    byLevel.STATE.map(row => [row.sourceFeatureId, row]),
  );
  for (const lga of byLevel.LGA) {
    const parent = stateBySourceFeatureId.get(lga.sourceParentStateFeatureId);
    if (!parent) {
      findings.push(finding("LGA_SOURCE_PARENT_STATE_CANDIDATE_MISSING", {
        sourceFeatureId: lga.sourceFeatureId,
        sourceParentStateFeatureId: lga.sourceParentStateFeatureId ?? null,
      }));
      continue;
    }
    if (lga.sourceParentStateCode !== parent.sourceCode ||
        lga.candidateCanonicalStateSourceId !== parent.candidateCanonicalSourceId ||
        lga.candidateCanonicalStateCode !== parent.candidateCanonicalCode ||
        lga.candidateCanonicalStateDatabaseId !== parent.candidateCanonicalDatabaseId) {
      findings.push(finding("LGA_CANONICAL_PARENT_STATE_MISMATCH", {
        sourceFeatureId: lga.sourceFeatureId,
        sourceParentStateFeatureId: lga.sourceParentStateFeatureId,
        expectedCanonicalStateSourceId: parent.candidateCanonicalSourceId,
        actualCanonicalStateSourceId: lga.candidateCanonicalStateSourceId ?? null,
      }));
    }
  }

  const safety = report?.safety ?? {};
  const requiredSafetyFlags = {
    candidateRowsOnly: true,
    approvedMappingsGenerated: false,
    crosswalkMappingsGenerated: false,
    databaseMutationPerformed: false,
    canonicalRecordsModified: false,
    serviceZonesModified: false,
    namesUsedAsFinalIdentityKeys: false,
    evidenceInvented: false,
    sourceSnapshotValidated: true,
  };
  for (const [key, expected] of Object.entries(requiredSafetyFlags)) {
    if (safety[key] !== expected) {
      findings.push(finding("CANDIDATE_SAFETY_FLAG_INVALID", {
        flag: key,
        expected,
        actual: safety[key] ?? null,
      }));
    }
  }

  const outcome = findings.length
    ? "STRUCTURAL_AUDIT_FAILED"
    : "STRUCTURE_VALIDATED_NOT_IDENTITY_VERIFIED";

  return {
    reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_AUDIT",
    schemaVersion: 1,
    outcome,
    identityVerified: false,
    approvalGranted: false,
    counts: {
      stateCandidates: byLevel.STATE.length,
      lgaCandidates: byLevel.LGA.length,
      totalCandidates: candidates.length,
      unresolvedLegacyLgas: report?.counts?.unresolvedLegacyLgas ?? null,
      legacyRecoveryFindings: report?.counts?.legacyRecoveryFindings ?? null,
      findings: findings.length,
    },
    findings,
    limitations: [
      "This audit validates candidate-draft structure, uniqueness, parent-State consistency, and review-state safety only.",
      "It does not inspect polygon geometry, topology, legal boundary status, or independently establish geographic identity.",
      "A clean result is not human approval and does not authorize database import or dataset attestation.",
    ],
  };
}

export { EXPECTED_COUNTS, EXPECTED_SOURCE_HASHES };
