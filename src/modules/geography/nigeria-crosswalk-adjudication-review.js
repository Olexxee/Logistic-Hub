import { validateNigeriaCrosswalkDecisionRegister } from "./nigeria-crosswalk-adjudication.js";
import { NIGERIA_CROSSWALK_SOURCE_KEYS } from "./nigeria-crosswalk-candidate-materializer.js";

const EXPECTED_INVENTORY = Object.freeze({
  [NIGERIA_CROSSWALK_SOURCE_KEYS.GRID3]: 811,
  [NIGERIA_CROSSWALK_SOURCE_KEYS.OCHA]: 811,
});

const QUEUES = Object.freeze({
  STATE_FOUNDATION: { priority: 1, title: "State foundation", rationale: "State identity and parent geography must be established before dependent LGA decisions." },
  POSSIBLE_LABEL_INVERSION: { priority: 2, title: "Possible label inversion", rationale: "Reciprocal spatial evidence suggests labels may be crossed; counterpart identity must not be inferred." },
  MATERIAL_SPATIAL_DIVERGENCE: { priority: 3, title: "Material spatial divergence", rationale: "Same-name pairing has materially divergent polygons and requires source/vintage/identity adjudication." },
  UNMATCHED_WITH_SPATIAL_LEAD: { priority: 4, title: "Unmatched feature with spatial lead", rationale: "A nearest-overlap lead exists but is diagnostic only; no counterpart is asserted." },
  UNMATCHED_SOURCE_FEATURE: { priority: 5, title: "Unmatched source feature", rationale: "No unique counterpart was established; retain as one-sided unresolved identity." },
  PAIRED_LGA_REVIEW: { priority: 6, title: "Paired LGA review", rationale: "Name and hierarchy pairing is a research lead, not proof of geographic identity." },
});

const round = value => typeof value === "number" ? Number(value.toFixed(6)) : null;

function classifyQueue(entry) {
  if (entry.level === "STATE") return "STATE_FOUNDATION";
  if (!entry.corroboratingSource) {
    return entry.researchNotes?.spatialCandidate
      ? "UNMATCHED_WITH_SPATIAL_LEAD"
      : "UNMATCHED_SOURCE_FEATURE";
  }
  if (entry.spatialAssessment?.status === "POSSIBLE_LABEL_INVERSION") return "POSSIBLE_LABEL_INVERSION";
  if (entry.spatialAssessment?.status === "MATERIAL_DIVERGENCE") return "MATERIAL_SPATIAL_DIVERGENCE";
  return "PAIRED_LGA_REVIEW";
}

function reviewRequirements(entry, queue) {
  const common = [
    "Verify source feature identity from the source publisher; do not rely on name similarity alone.",
    "Record the exact evidence URL, publisher, evidence type, what it supports, and why it is relevant.",
    "Record reviewer identity, timestamp, and a reasoned disposition; leave pending if evidence is insufficient.",
  ];
  if (entry.level === "STATE") return [
    "Confirm GRID3 and OCHA State identities independently, including source identifiers and parent-country context.",
    "Compare State geometry differences and source vintages; do not infer legal boundary equivalence from high IoU.",
    "Confirm the proposed Logistic Hub canonical State target against authoritative administrative references.",
    ...common,
  ];
  if (queue === "POSSIBLE_LABEL_INVERSION") return [
    "Inspect both original polygons and the reciprocal pair diagnostics; do not swap or assign counterparts automatically.",
    "Verify each feature's official identity independently using authoritative source records and administrative hierarchy.",
    "Keep the decision blocked while spatialAssessment.status is POSSIBLE_LABEL_INVERSION.",
    ...common,
  ];
  if (queue === "MATERIAL_SPATIAL_DIVERGENCE") return [
    "Investigate boundary vintage, administrative changes, source lineage, geometry generalization, and possible feature-label errors.",
    "Obtain authoritative identity evidence and independent parent-State evidence from at least two distinct publishers.",
    "If identity is accepted despite divergence, document an allowed spatialConflictDisposition and its evidence; do not use the disposition as a substitute for evidence.",
    ...common,
  ];
  if (queue.startsWith("UNMATCHED")) return [
    "Research the source feature's official name, historical names, spelling variants, language variants, and statutory history.",
    "Treat any spatialCandidate as a lead only; never convert it into a paired counterpart without independent identity evidence.",
    "If no defensible counterpart exists, retain UNRESOLVED_IDENTITY and document why the source feature remains unmatched.",
    "For an LGA identity decision, establish parent-State identity using at least two distinct publishers.",
    ...common,
  ];
  return [
    "Verify the paired features' identities independently; normalized name and parent-State equality are candidate-generation criteria only.",
    "For an LGA, establish both identity and parent-State support from at least two distinct publishers.",
    "If a name variant is genuine, record a distinct alias with language tag, script where known, publisher, and source URL.",
    ...common,
  ];
}

function sourceSummary(source) {
  if (!source) return null;
  return {
    datasetKey: source.datasetKey ?? null,
    featureId: source.featureId ?? null,
    code: source.code ?? null,
    name: source.name ?? null,
    geometrySha256: source.geometrySha256 ?? null,
    parentFeatureId: source.parentFeatureId ?? null,
    parentCode: source.parentCode ?? null,
    parentName: source.parentName ?? null,
  };
}

function makeReviewItem(entry, index) {
  const queueKey = classifyQueue(entry);
  const queue = QUEUES[queueKey];
  const spatial = entry.spatialAssessment ?? {};
  const source = sourceSummary(entry.source);
  const corroboratingSource = sourceSummary(entry.corroboratingSource);
  const canonical = entry.canonical ?? {};
  const reciprocal = entry.researchNotes?.reciprocalSpatialCandidate ?? null;
  const spatialCandidate = entry.researchNotes?.spatialCandidate ?? null;
  const stableId = [
    entry.level,
    source?.datasetKey,
    source?.featureId,
    corroboratingSource?.datasetKey ?? "UNPAIRED",
    corroboratingSource?.featureId ?? "UNPAIRED",
  ].join(":");

  return {
    reviewId: stableId,
    registerEntryIndex: index,
    level: entry.level,
    queue: queueKey,
    priority: queue.priority,
    queueTitle: queue.title,
    queueRationale: queue.rationale,
    status: entry.decision?.status ?? "INVALID",
    classification: entry.classification ?? null,
    source,
    corroboratingSource,
    canonicalCandidate: {
      stateId: canonical.stateId ?? null,
      stateName: canonical.stateName ?? source?.parentName ?? null,
      parentStateName: source?.parentName ?? corroboratingSource?.parentName ?? null,
      stateCode: canonical.stateCode ?? null,
      lgaId: canonical.lgaId ?? null,
      lgaName: canonical.lgaName ?? null,
      lgaCode: canonical.lgaCode ?? null,
      parentStateId: canonical.parentStateId ?? null,
    },
    spatialAssessment: {
      status: spatial.status ?? null,
      overlapRatio: round(spatial.overlapRatio),
      metric: spatial.metric ?? null,
      findingReference: spatial.findingReference ?? null,
      rationale: spatial.rationale ?? null,
    },
    reciprocalSpatialCandidate: reciprocal,
    unmatchedSpatialCandidate: spatialCandidate,
    currentEvidenceCount: Array.isArray(entry.evidence) ? entry.evidence.length : 0,
    candidateClassification: entry.classification ?? null,
    candidateBasis: entry.researchNotes?.pairingBasis ?? null,
    candidateConfidence: "NOT_SCORED",
    nameEvidence: {
      sourceName: source?.name ?? null,
      corroboratingName: corroboratingSource?.name ?? null,
      sourceParentName: source?.parentName ?? null,
      corroboratingParentName: corroboratingSource?.parentName ?? null,
      normalizedNamePairing: entry.researchNotes?.pairingBasis ?? null,
      differentNameSpatialLead: Boolean(reciprocal || spatialCandidate),
    },
    evidenceReferences: {
      spatialFindingReference: spatial.findingReference ?? null,
      reciprocalSpatialCandidate: reciprocal,
      unmatchedSpatialCandidate: spatialCandidate,
      sourceFeatureIds: [source?.featureId, corroboratingSource?.featureId].filter(Boolean),
    },
    duplicateConflictFlags: {
      sourceIdentityDuplicate: false,
      canonicalTargetDuplicate: false,
    },
    nameVariants: Array.isArray(entry.nameVariants) ? entry.nameVariants : [],
    statutoryChange: entry.statutoryChange ?? null,
    reviewRequirements: reviewRequirements(entry, queueKey),
    guardrails: {
      namesAloneDoNotEstablishIdentity: true,
      spatialCandidateIsNotCounterpart: Boolean(spatialCandidate),
      approvalAllowedByThisReport: false,
      parentStateDecisionRequiredForLga: entry.level === "LGA",
    },
  };
}

function countBy(items, selector) {
  return items.reduce((counts, item) => {
    const key = selector(item);
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

export function buildNigeriaCrosswalkAdjudicationReview(register, { expectedInventory = EXPECTED_INVENTORY, stateCode } = {}) {
  if (register?.reportType !== "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER" ||
      register?.schemaVersion !== 1 || !Array.isArray(register.entries)) {
    throw new Error("Unsupported or incomplete Nigeria crosswalk adjudication register.");
  }

  // Enforce the initial-review lifecycle before full approval validation. A finalized
  // decision may be otherwise incomplete, but this planner must reject it explicitly.
  if (register.entries.some(entry => entry?.decision?.status !== "PENDING")) {
    throw new Error("Initial review-plan generation requires every adjudication decision to remain PENDING.");
  }

  const validation = validateNigeriaCrosswalkDecisionRegister(register, expectedInventory);
  if (validation.outcome !== "REGISTER_STRUCTURE_VALID") {
    throw new Error(`Adjudication register failed validation: ${validation.findings.map(item => item.code).join(", ")}`);
  }
  if (register.safety?.databaseMutationPerformed !== false ||
      register.safety?.canonicalRecordsModified !== false ||
      register.safety?.serviceZonesModified !== false ||
      register.safety?.mappingsPersisted !== false ||
      register.safety?.mappingsApproved !== false ||
      register.safety?.identityVerified !== false ||
      register.safety?.approvalGranted !== false) {
    throw new Error("Review report requires a read-only, unapproved adjudication register.");
  }

  if (stateCode && stateCode !== "NG-OS") {
    throw new Error("Scoped adjudication review is currently restricted to Osun (NG-OS).");
  }
  const selectedEntries = stateCode
    ? register.entries.filter(entry => entry.level === "STATE"
      ? entry.canonical?.stateCode === stateCode
      : entry.source?.parentCode === "OS" || entry.canonical?.stateCode === stateCode)
    : register.entries;
  const items = selectedEntries.map(makeReviewItem);
  if (stateCode && (items.filter(item => item.level === "STATE").length !== 1 ||
      items.filter(item => item.level === "LGA").length !== 30 || items.length !== 31)) {
    throw new Error(`Osun adjudication worklist must contain exactly 1 State and 30 LGAs; received ${items.filter(item => item.level === "STATE").length} States and ${items.filter(item => item.level === "LGA").length} LGAs.`);
  }
  const sourceIdentityCounts = new Map();
  const canonicalTargetCounts = new Map();
  for (const item of items) {
    for (const source of [item.source, item.corroboratingSource]) {
      if (!source?.datasetKey || !source?.featureId) continue;
      const key = `${source.datasetKey}:${source.featureId}`;
      sourceIdentityCounts.set(key, (sourceIdentityCounts.get(key) ?? 0) + 1);
    }
    const targetId = item.level === "STATE"
      ? item.canonicalCandidate.stateId
      : item.canonicalCandidate.lgaId;
    if (targetId) canonicalTargetCounts.set(targetId, (canonicalTargetCounts.get(targetId) ?? 0) + 1);
  }
  for (const item of items) {
    const sourceKeys = [item.source, item.corroboratingSource]
      .filter(source => source?.datasetKey && source?.featureId)
      .map(source => `${source.datasetKey}:${source.featureId}`);
    const targetId = item.level === "STATE"
      ? item.canonicalCandidate.stateId
      : item.canonicalCandidate.lgaId;
    item.duplicateConflictFlags = {
      sourceIdentityDuplicate: sourceKeys.some(key => sourceIdentityCounts.get(key) > 1),
      canonicalTargetDuplicate: Boolean(targetId && canonicalTargetCounts.get(targetId) > 1),
    };
  }
  const queueCounts = countBy(items, item => item.queue);
  const statusCounts = countBy(items, item => item.status);
  const levelCounts = countBy(items, item => item.level);
  const sourceFeatureCounts = {};
  for (const item of items) {
    for (const source of [item.source, item.corroboratingSource]) {
      if (source?.datasetKey) sourceFeatureCounts[source.datasetKey] = (sourceFeatureCounts[source.datasetKey] ?? 0) + 1;
    }
  }

  items.sort((a, b) =>
    a.priority - b.priority ||
    (a.spatialAssessment.overlapRatio ?? 2) - (b.spatialAssessment.overlapRatio ?? 2) ||
    a.reviewId.localeCompare(b.reviewId, "en"));

  const queueOrder = Object.keys(QUEUES);
  const queues = queueOrder
    .filter(key => queueCounts[key])
    .map(key => ({
      key,
      priority: QUEUES[key].priority,
      title: QUEUES[key].title,
      rationale: QUEUES[key].rationale,
      count: queueCounts[key],
      reviewIds: items.filter(item => item.queue === key).map(item => item.reviewId),
    }));

  return {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REVIEW_PLAN",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    outcome: "PENDING_HUMAN_ADJUDICATION",
    scope: stateCode ? { stateCode, stateName: "Osun", independentSubset: true, nationalDatasetVerificationUnaffected: true } : { stateCode: null, independentSubset: false },
    sourceRegister: {
      reportType: register.reportType,
      schemaVersion: register.schemaVersion,
      generatedAt: register.generatedAt ?? null,
      sourceArtifacts: register.sourceArtifacts ?? null,
      validationOutcome: validation.outcome,
      validationFindings: validation.findings.length,
    },
    counts: {
      decisions: items.length,
      states: levelCounts.STATE ?? 0,
      lgas: levelCounts.LGA ?? 0,
      pending: statusCounts.PENDING ?? 0,
      approved: statusCounts.APPROVED ?? 0,
      unresolved: statusCounts.UNRESOLVED ?? 0,
      rejected: statusCounts.REJECTED ?? 0,
      sourceFeatures: sourceFeatureCounts,
      queues: queueCounts,
    },
    reviewOrder: queues,
    limitations: [
      "This report prioritizes review; it does not determine geographic identity.",
      "Name and hierarchy matches are research leads, not identity proof.",
      "IoU thresholds are triage signals, not legal or universal identity standards.",
      "Nearest-overlap candidates for unmatched features are diagnostics only and are not asserted counterparts.",
      "Evidence publisher independence, authority, factual accuracy, and legal effect require human assessment.",
      "No mapping is persisted or approved; booking remains subject to the separate mapping and attestation gates.",
    ],
    safety: {
      databaseReadOnly: true,
      databaseMutationPerformed: false,
      canonicalRecordsModified: false,
      serviceZonesModified: false,
      mappingsPersisted: false,
      mappingsApproved: false,
      identityVerified: false,
      approvalGranted: false,
    },
    items,
  };
}

export function renderNigeriaCrosswalkAdjudicationReviewMarkdown(report) {
  const lines = [
    "# Nigeria crosswalk adjudication review plan",
    "",
    `- Generated: ${report.generatedAt}`,
    `- Outcome: ${report.outcome}`,
    ...(report.scope?.stateCode ? [`- Scope: ${report.scope.stateName} (${report.scope.stateCode}); nationwide dataset remains independently pending`] : []),
    `- Register decisions: ${report.counts.decisions}`,
    `- Pending: ${report.counts.pending}`,
    `- Structural validation: ${report.sourceRegister.validationOutcome}`,
    "",
    "## Review queues",
    "",
    "| Priority | Queue | Records |",
    "|---:|---|---:|",
    ...report.reviewOrder.map(queue => `| ${queue.priority} | ${queue.title} | ${queue.count} |`),
    "",
    "## Review guardrails",
    "",
    ...report.limitations.map(item => `- ${item}`),
    "",
    "## Record-level worklist",
    "",
  ];

  for (const item of report.items) {
    const left = item.source;
    const right = item.corroboratingSource;
    const pairLabel = right
      ? `${left.name} (${left.datasetKey}) ↔ ${right.name} (${right.datasetKey})`
      : `${left.name} (${left.datasetKey}; one-sided)`;
    lines.push(
      `### P${item.priority} · ${item.queueTitle} · ${item.level}`,
      "",
      `- Review ID: \`${item.reviewId}\``,
      `- Feature: ${pairLabel}`,
      `- Parent: ${left.parentName ?? "—"}`,
      `- Classification/status: ${item.classification} / ${item.status}`,
      `- Spatial: ${item.spatialAssessment.status ?? "—"}; IoU: ${item.spatialAssessment.overlapRatio ?? "not available"}`,
      `- Canonical candidate: ${item.canonicalCandidate.lgaName ?? item.canonicalCandidate.stateName ?? "—"}`,
      `- Evidence currently attached: ${item.currentEvidenceCount}`,
      "",
      "Required review:",
      ...item.reviewRequirements.map(requirement => `- [ ] ${requirement}`),
      "",
    );
  }
  return `${lines.join("\n")}\n`;
}
