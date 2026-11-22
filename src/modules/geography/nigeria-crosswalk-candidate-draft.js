const EXPECTED_HASHES = Object.freeze({
  states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
  lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
});
const SOURCE_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const normalize = value => String(value ?? "").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");

const finding = (code, details = {}) => ({ code, ...details });

export function buildNigeriaCrosswalkCandidateDraft({
  legacyRecovery,
  gapReview,
  canonicalGeography,
  canonicalSource,
}) {
  const findings = [];
  const expectedVersion = `${EXPECTED_HASHES.states}-${EXPECTED_HASHES.lgas}`;
  const legacyHashes = legacyRecovery?.source?.hashes ?? {};
  const gapHashes = {
    states: gapReview?.source?.stateSha256 ?? null,
    lgas: gapReview?.source?.lgaSha256 ?? null,
  };
  const sourceSnapshotValid = Object.keys(EXPECTED_HASHES).every(level =>
    legacyHashes[level] === EXPECTED_HASHES[level] && gapHashes[level] === EXPECTED_HASHES[level],
  );
  for (const level of ["states", "lgas"]) {
    if (legacyHashes[level] !== EXPECTED_HASHES[level]) {
      findings.push(finding("LEGACY_SOURCE_HASH_MISMATCH", { level, expected: EXPECTED_HASHES[level], actual: legacyHashes[level] ?? null }));
    }
    if (gapHashes[level] !== EXPECTED_HASHES[level]) {
      findings.push(finding("GAP_REVIEW_SOURCE_HASH_MISMATCH", { level, expected: EXPECTED_HASHES[level], actual: gapHashes[level] }));
    }
    if (legacyHashes[level] !== gapHashes[level]) {
      findings.push(finding("SOURCE_REPORT_SNAPSHOT_MISMATCH", { level, legacy: legacyHashes[level] ?? null, gapReview: gapHashes[level] }));
    }
  }
  if (legacyRecovery?.reportType !== "NIGERIA_GRID3_LEGACY_COMPARISON_RECOVERY") findings.push(finding("LEGACY_RECOVERY_REPORT_INVALID"));
  if (gapReview?.reportType !== "GRID3_LGA_GAP_REVIEW_PROPOSALS") findings.push(finding("LGA_GAP_REVIEW_REPORT_INVALID"));
  if (!Array.isArray(legacyRecovery?.rows)) findings.push(finding("LEGACY_RECOVERY_ROWS_MISSING"));
  if (!Array.isArray(gapReview?.proposals)) findings.push(finding("LGA_GAP_PROPOSALS_MISSING"));
  if (!Array.isArray(canonicalGeography)) findings.push(finding("CANONICAL_GEOGRAPHY_INVALID"));
  if (!canonicalSource?.name || !canonicalSource?.version) findings.push(finding("CANONICAL_SOURCE_PROVENANCE_MISSING"));
  if (legacyRecovery?.counts?.canonicalStates !== 37 || legacyRecovery?.counts?.canonicalLgas !== 774) {
    findings.push(finding("LEGACY_CANONICAL_COUNTS_INVALID", { states: legacyRecovery?.counts?.canonicalStates ?? null, lgas: legacyRecovery?.counts?.canonicalLgas ?? null }));
  }
  if (gapReview?.canonicalDatabaseSnapshot?.states !== 37 || gapReview?.canonicalDatabaseSnapshot?.lgas !== 774 || !gapReview?.canonicalDatabaseSnapshot?.sha256) {
    findings.push(finding("GAP_REVIEW_CANONICAL_SNAPSHOT_INVALID", { states: gapReview?.canonicalDatabaseSnapshot?.states ?? null, lgas: gapReview?.canonicalDatabaseSnapshot?.lgas ?? null }));
  }
  if (!legacyRecovery?.canonicalSnapshot?.sha256) findings.push(finding("LEGACY_CANONICAL_SNAPSHOT_DIGEST_MISSING"));

  const stateByCode = new Map();
  const lgaByParentAndCode = new Map();
  for (const state of canonicalGeography ?? []) {
    stateByCode.set(state.code, [...(stateByCode.get(state.code) ?? []), state]);
    for (const lga of state.lgas ?? []) {
      const key = `${state.sourceId}|${lga.code}`;
      lgaByParentAndCode.set(key, [...(lgaByParentAndCode.get(key) ?? []), lga]);
    }
  }

  const canGenerateCandidates = sourceSnapshotValid &&
    legacyRecovery?.reportType === "NIGERIA_GRID3_LEGACY_COMPARISON_RECOVERY" &&
    gapReview?.reportType === "GRID3_LGA_GAP_REVIEW_PROPOSALS" &&
    Array.isArray(legacyRecovery?.rows) && Array.isArray(gapReview?.proposals) &&
    Array.isArray(canonicalGeography) && Boolean(canonicalSource?.name && canonicalSource?.version) &&
    legacyRecovery?.counts?.canonicalStates === 37 && legacyRecovery?.counts?.canonicalLgas === 774 &&
    gapReview?.canonicalDatabaseSnapshot?.states === 37 && gapReview?.canonicalDatabaseSnapshot?.lgas === 774 &&
    Boolean(legacyRecovery?.canonicalSnapshot?.sha256 && gapReview?.canonicalDatabaseSnapshot?.sha256);
  const recoveryRows = legacyRecovery?.rows ?? [];
  const recoveryStateByDatabaseId = new Map();
  const recoveryStateDatabaseIdByCanonicalSourceId = new Map();
  for (const row of recoveryRows.filter(item => item.level === "STATE" && item.status === "LEGACY_NAME_MATCH_UNVERIFIED")) {
    if (row.canonicalRecordId) recoveryStateByDatabaseId.set(row.canonicalRecordId, row);
    const canonicalMatches = stateByCode.get(row.canonicalCode) ?? [];
    if (row.canonicalRecordId && canonicalMatches.length === 1) {
      recoveryStateDatabaseIdByCanonicalSourceId.set(canonicalMatches[0].sourceId, row.canonicalRecordId);
    }
  }

  const candidates = [];
  const sourceKeys = new Set();
  const targetKeys = new Set();
  const addCandidate = candidate => {
    const sourceKey = `${candidate.level}:${candidate.sourceFeatureId}`;
    if (!candidate.sourceFeatureId || !candidate.sourceCode) {
      findings.push(finding("CANDIDATE_SOURCE_IDENTITY_INCOMPLETE", { level: candidate.level, sourceFeatureId: candidate.sourceFeatureId ?? null }));
      return;
    }
    if (sourceKeys.has(sourceKey)) {
      findings.push(finding("DUPLICATE_SOURCE_CANDIDATE", { level: candidate.level, sourceFeatureId: candidate.sourceFeatureId }));
      return;
    }
    sourceKeys.add(sourceKey);
    if (!candidate.candidateCanonicalSourceId || !candidate.candidateCanonicalCode || !candidate.candidateCanonicalDatabaseId) {
      findings.push(finding("CANDIDATE_CANONICAL_IDENTITY_INCOMPLETE", { level: candidate.level, sourceFeatureId: candidate.sourceFeatureId }));
      return;
    }
    const targetKey = `${candidate.level}:${candidate.candidateCanonicalSourceId}`;
    if (targetKeys.has(targetKey)) {
      findings.push(finding("DUPLICATE_CANONICAL_CANDIDATE_TARGET", { level: candidate.level, canonicalSourceId: candidate.candidateCanonicalSourceId }));
    }
    targetKeys.add(targetKey);
    candidates.push({
      ...candidate,
      candidateStatus: "PENDING_HUMAN_REVIEW",
      evidence: null,
      reviewer: null,
      reviewedAt: null,
      approvalEligible: false,
    });
  };

  for (const row of canGenerateCandidates ? recoveryRows : []) {
    if (row.status !== "LEGACY_NAME_MATCH_UNVERIFIED") continue;
    if (row.level === "STATE") {
      const matches = stateByCode.get(row.canonicalCode) ?? [];
      if (matches.length !== 1) {
        findings.push(finding("CANONICAL_STATE_SEED_REFERENCE_NOT_UNIQUE", { sourceFeatureId: row.sourceFeatureId, canonicalCode: row.canonicalCode, matches: matches.length }));
        continue;
      }
      const state = matches[0];
      addCandidate({
        level: "STATE",
        sourceFeatureId: row.sourceFeatureId,
        sourceCode: row.sourceCode,
        sourceName: row.sourceName,
        candidateCanonicalSourceId: state.sourceId,
        candidateCanonicalCode: state.code,
        candidateCanonicalName: state.name,
        candidateCanonicalDatabaseId: row.canonicalRecordId,
        candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH",
        evidenceRequired: ["Independent authoritative identity evidence", "Reviewer rationale", "Reviewer identity and review date"],
      });
      continue;
    }
    if (row.level !== "LGA") continue;
    if (!row.sourceParentFeatureId || !row.sourceParentCode) {
      findings.push(finding("SOURCE_PARENT_STATE_IDENTITY_INCOMPLETE", { sourceFeatureId: row.sourceFeatureId }));
      continue;
    }
    const parentState = recoveryStateByDatabaseId.get(row.canonicalParentStateId);
    const canonicalParentMatches = parentState ? stateByCode.get(parentState.canonicalCode) ?? [] : [];
    if (canonicalParentMatches.length !== 1) {
      findings.push(finding("CANONICAL_PARENT_STATE_SEED_REFERENCE_NOT_UNIQUE", { sourceFeatureId: row.sourceFeatureId, canonicalParentStateId: row.canonicalParentStateId ?? null, matches: canonicalParentMatches.length }));
      continue;
    }
    const canonicalParent = canonicalParentMatches[0];
    const lgaMatches = lgaByParentAndCode.get(`${canonicalParent.sourceId}|${row.canonicalCode}`) ?? [];
    if (lgaMatches.length !== 1) {
      findings.push(finding("CANONICAL_LGA_SEED_REFERENCE_NOT_UNIQUE", { sourceFeatureId: row.sourceFeatureId, canonicalCode: row.canonicalCode, matches: lgaMatches.length }));
      continue;
    }
    const lga = lgaMatches[0];
    addCandidate({
      level: "LGA",
      sourceFeatureId: row.sourceFeatureId,
      sourceCode: row.sourceCode,
      sourceName: row.sourceName,
      sourceParentStateFeatureId: row.sourceParentFeatureId ?? null,
      sourceParentStateCode: row.sourceParentCode ?? null,
      candidateCanonicalSourceId: lga.sourceId,
      candidateCanonicalCode: lga.code,
      candidateCanonicalName: lga.name,
      candidateCanonicalStateSourceId: canonicalParent.sourceId,
      candidateCanonicalStateCode: canonicalParent.code,
      candidateCanonicalDatabaseId: row.canonicalRecordId,
      candidateCanonicalStateDatabaseId: row.canonicalParentStateId,
      candidateBasis: "LEGACY_NORMALIZED_PARENT_AND_LGA_NAME_MATCH",
      evidenceRequired: ["Independent authoritative LGA identity evidence", "GRID3 parent-State identity evidence", "Reviewer rationale", "Reviewer identity and review date"],
    });
  }

  for (const row of canGenerateCandidates ? gapReview?.proposals ?? [] : []) {
    addCandidate({
      level: "LGA",
      sourceFeatureId: row.sourceFeatureId,
      sourceCode: row.sourceCode,
      sourceName: row.sourceLgaName,
      sourceParentStateFeatureId: row.sourceParentFeatureId,
      sourceParentStateCode: row.sourceParentStateCode,
      candidateCanonicalSourceId: row.canonicalLga?.sourceId,
      candidateCanonicalCode: row.canonicalLga?.code,
      candidateCanonicalName: row.canonicalLga?.name,
      candidateCanonicalStateSourceId: row.canonicalState?.sourceId,
      candidateCanonicalStateCode: row.canonicalState?.code,
      candidateCanonicalDatabaseId: row.canonicalLga?.databaseId,
      candidateCanonicalStateDatabaseId: row.canonicalState?.databaseId,
      candidateBasis: row.candidateBasis,
      evidenceRequired: row.evidenceRequired,
    });
  }

  const levelCounts = {
    stateCandidates: candidates.filter(row => row.level === "STATE").length,
    lgaCandidates: candidates.filter(row => row.level === "LGA").length,
  };
  return {
    reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    outcome: findings.length ? "REVIEW_REQUIRED" : "CANDIDATES_READY_FOR_HUMAN_REVIEW",
    source: {
      sourceKey: SOURCE_KEY,
      sourceVersion: expectedVersion,
      hashes: EXPECTED_HASHES,
    },
    canonical: { name: canonicalSource?.name ?? null, version: canonicalSource?.version ?? null },
    canonicalDatabaseSnapshot: legacyRecovery?.canonicalSnapshot ?? gapReview?.canonicalDatabaseSnapshot ?? null,
    counts: {
      ...levelCounts,
      unresolvedLegacyStates: legacyRecovery?.counts?.unresolvedSourceStates ?? null,
      unresolvedLegacyLgas: legacyRecovery?.counts?.unresolvedSourceLgas ?? null,
      unresolvedHistoricGapNames: gapReview?.counts?.unresolvedHistoricNames ?? null,
      legacyRecoveryFindings: legacyRecovery?.findings?.length ?? null,
      gapReviewFindings: gapReview?.findings?.length ?? null,
      findings: findings.length,
    },
    mappings: [],
    candidates,
    findings,
    safety: {
      candidateRowsOnly: true,
      approvedMappingsGenerated: false,
      crosswalkMappingsGenerated: false,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      namesUsedAsFinalIdentityKeys: false,
      evidenceInvented: false,
      sourceSnapshotValidated: sourceSnapshotValid,
      note: "Candidates are reconstructed review leads only. They are intentionally stored outside mappings; copy a candidate into mappings only after independent evidence and human approval.",
    },
  };
}
