import { normalizeAdministrativeLabel } from "./grid3-ocha-inventory-comparison.js";

const LEVELS = new Set(["STATE", "LGA"]);
const CLASSIFICATIONS = new Set([
  "EXACT_NAME_AND_HIERARCHY",
  "NAME_VARIANT",
  "STATUTORY_CHANGE",
  "SPATIAL_CONFLICT",
  "UNRESOLVED_IDENTITY",
]);
const SPATIAL_STATUSES = new Set([
  "NOT_ASSESSED",
  "CONSISTENT",
  "MATERIAL_DIVERGENCE",
  "POSSIBLE_LABEL_INVERSION",
  "NOT_COMPARABLE",
]);
const REVIEW_STATUSES = new Set(["PENDING", "APPROVED", "REJECTED", "UNRESOLVED"]);
const SPATIAL_CONFLICT_STATUSES = new Set(["MATERIAL_DIVERGENCE", "POSSIBLE_LABEL_INVERSION"]);
const APPROVABLE_SPATIAL_DISPOSITIONS = new Set([
  "AUTHORITATIVE_EVIDENCE_RESOLVES_IDENTITY",
  "DOCUMENTED_SOURCE_VINTAGE_DIFFERENCE",
]);
const finding = (code, details = {}) => ({ code, ...details });
const nonBlank = value => typeof value === "string" && value.trim().length > 0;
const isHttps = value => typeof value === "string" && /^https:\/\//i.test(value);
const normalizePublisher = value => String(value ?? "").trim().toLocaleLowerCase("en");

function validateEvidence(evidence, level, requireSufficiency, findings) {
  if (!Array.isArray(evidence)) {
    findings.push(finding("EVIDENCE_LIST_REQUIRED"));
    return;
  }

  for (const [index, item] of evidence.entries()) {
    if (!item || !nonBlank(item.title) || !nonBlank(item.publisher) ||
        !isHttps(item.url) || !nonBlank(item.evidenceType) ||
        !Array.isArray(item.supports) || item.supports.length === 0 ||
        !nonBlank(item.relevanceRationale)) {
      findings.push(finding("EVIDENCE_ITEM_INCOMPLETE", { index }));
    }
  }

  if (!requireSufficiency) return;

  const valid = evidence.filter(item =>
    item && nonBlank(item.publisher) && Array.isArray(item.supports));
  const support = new Set(valid.flatMap(item => item.supports));
  if (!support.has("IDENTITY")) findings.push(finding("IDENTITY_EVIDENCE_MISSING"));

  if (level === "LGA") {
    if (!support.has("PARENT_STATE")) findings.push(finding("PARENT_STATE_EVIDENCE_MISSING"));
    const publishers = new Set(valid.map(item => normalizePublisher(item.publisher)));
    if (publishers.size < 2) {
      findings.push(finding("LGA_INDEPENDENT_PUBLISHER_COUNT_INSUFFICIENT", {
        actual: publishers.size,
        expected: 2,
      }));
    }
  }
}

export function validateNigeriaCrosswalkDecision(decision) {
  const findings = [];
  const level = decision?.level;
  const classification = decision?.classification;
  const spatial = decision?.spatialAssessment ?? {};
  const review = decision?.decision ?? {};
  const source = decision?.source ?? {};
  const corroborating = decision?.corroboratingSource ?? {};
  const canonical = decision?.canonical ?? {};

  if (decision?.schemaVersion !== 1) findings.push(finding("DECISION_SCHEMA_VERSION_UNSUPPORTED"));
  if (decision?.identityVerified === true || decision?.approvalGranted === true) {
    findings.push(finding("DECISION_MUST_NOT_SELF_ASSERT_IDENTITY_OR_APPROVAL"));
  }
  if (!LEVELS.has(level)) findings.push(finding("DECISION_LEVEL_INVALID", { actual: level ?? null }));
  if (!CLASSIFICATIONS.has(classification)) {
    findings.push(finding("DECISION_CLASSIFICATION_INVALID", { actual: classification ?? null }));
  }

  if (!nonBlank(source.datasetKey) || !nonBlank(source.featureId) ||
      !nonBlank(source.code) || !nonBlank(source.name)) {
    findings.push(finding("SOURCE_FEATURE_IDENTITY_INCOMPLETE", { source: "source" }));
  }
  const hasCorroboratingSource = nonBlank(corroborating.datasetKey) &&
    nonBlank(corroborating.featureId) && nonBlank(corroborating.code) && nonBlank(corroborating.name);
  if (decision?.corroboratingSource && !hasCorroboratingSource) {
    findings.push(finding("SOURCE_FEATURE_IDENTITY_INCOMPLETE", { source: "corroboratingSource" }));
  }
  if (hasCorroboratingSource && source.datasetKey === corroborating.datasetKey) {
    findings.push(finding("CROSS_SOURCE_DATASETS_MUST_BE_DISTINCT"));
  }
  if (classification !== "UNRESOLVED_IDENTITY" && !hasCorroboratingSource) {
    findings.push(finding("CLASSIFICATION_REQUIRES_CORROBORATING_SOURCE"));
  }
  if (classification === "EXACT_NAME_AND_HIERARCHY" && hasCorroboratingSource &&
      normalizeAdministrativeLabel(source.name) !== normalizeAdministrativeLabel(corroborating.name)) {
    findings.push(finding("EXACT_NAME_CLASSIFICATION_LABELS_DO_NOT_MATCH"));
  }

  if (level === "STATE") {
    if (source.parentFeatureId || source.parentCode || source.parentName ||
        (hasCorroboratingSource && (corroborating.parentFeatureId || corroborating.parentCode || corroborating.parentName))) {
      findings.push(finding("STATE_SOURCE_MUST_NOT_HAVE_PARENT"));
    }
  } else if (level === "LGA") {
    if (!nonBlank(source.parentFeatureId) || !nonBlank(source.parentCode) || !nonBlank(source.parentName)) {
      findings.push(finding("LGA_SOURCE_PARENT_IDENTITY_INCOMPLETE", { source: "source" }));
    }
    if (hasCorroboratingSource &&
        (!nonBlank(corroborating.parentFeatureId) || !nonBlank(corroborating.parentCode) || !nonBlank(corroborating.parentName))) {
      findings.push(finding("LGA_SOURCE_PARENT_IDENTITY_INCOMPLETE", { source: "corroboratingSource" }));
    }
    if (classification === "EXACT_NAME_AND_HIERARCHY" && hasCorroboratingSource &&
        normalizeAdministrativeLabel(source.parentName) !== normalizeAdministrativeLabel(corroborating.parentName)) {
      findings.push(finding("EXACT_PARENT_CLASSIFICATION_LABELS_DO_NOT_MATCH"));
    }
  }

  const isApproved = review.status === "APPROVED";
  if (isApproved && !nonBlank(canonical.stateId)) findings.push(finding("CANONICAL_STATE_ID_REQUIRED"));
  if (level === "STATE" && isApproved && !nonBlank(canonical.stateName)) {
    findings.push(finding("CANONICAL_STATE_LABEL_REQUIRED"));
  }
  if (level === "LGA") {
    if (isApproved && !nonBlank(canonical.lgaId)) findings.push(finding("CANONICAL_LGA_ID_REQUIRED"));
    if (isApproved && !nonBlank(canonical.lgaName)) findings.push(finding("CANONICAL_LGA_LABEL_REQUIRED"));
    if ((canonical.parentStateId || canonical.stateId) && canonical.parentStateId !== canonical.stateId) {
      findings.push(finding("CANONICAL_PARENT_STATE_MISMATCH"));
    }
  }

  if (!SPATIAL_STATUSES.has(spatial.status)) {
    findings.push(finding("SPATIAL_ASSESSMENT_STATUS_INVALID", { actual: spatial.status ?? null }));
  }
  if (spatial.overlapRatio !== undefined &&
      (typeof spatial.overlapRatio !== "number" || spatial.overlapRatio < 0 || spatial.overlapRatio > 1)) {
    findings.push(finding("SPATIAL_OVERLAP_RATIO_INVALID"));
  }
  if (spatial.status === "CONSISTENT" && typeof spatial.overlapRatio !== "number") {
    findings.push(finding("SPATIAL_CONSISTENCY_REQUIRES_OVERLAP_METRIC"));
  }
  if (SPATIAL_CONFLICT_STATUSES.has(spatial.status) &&
      (!nonBlank(spatial.findingReference) || !nonBlank(spatial.rationale))) {
    findings.push(finding("SPATIAL_CONFLICT_REQUIRES_FINDING_AND_RATIONALE"));
  }

  if (classification === "SPATIAL_CONFLICT" &&
      (!hasCorroboratingSource || !SPATIAL_CONFLICT_STATUSES.has(spatial.status))) {
    findings.push(finding("SPATIAL_CONFLICT_CLASSIFICATION_REQUIRES_CONFLICT_STATUS"));
  }
  if (SPATIAL_CONFLICT_STATUSES.has(spatial.status) && classification !== "SPATIAL_CONFLICT") {
    findings.push(finding("SPATIAL_CONFLICT_STATUS_REQUIRES_CONFLICT_CLASSIFICATION"));
  }

  const aliases = decision?.nameVariants ?? [];
  if (!Array.isArray(aliases)) {
    findings.push(finding("NAME_VARIANTS_MUST_BE_ARRAY"));
  } else {
    aliases.forEach((alias, index) => {
      if (!alias || !nonBlank(alias.value) || !nonBlank(alias.languageTag) ||
          !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(alias.languageTag) ||
          (alias.script !== undefined && alias.script !== null &&
            !/^[A-Z][a-z]{3}$/.test(alias.script)) ||
          !nonBlank(alias.publisher) || !isHttps(alias.sourceUrl)) {
        findings.push(finding("NAME_VARIANT_INCOMPLETE", { index }));
      }
    });
  }
  if (classification === "NAME_VARIANT" &&
      (!hasCorroboratingSource || !Array.isArray(aliases) || aliases.length === 0 ||
       !aliases.some(alias => nonBlank(alias?.value) &&
         alias.value.trim().toLocaleLowerCase("en") !== source.name?.trim().toLocaleLowerCase("en") &&
         alias.value.trim().toLocaleLowerCase("en") !== corroborating.name?.trim().toLocaleLowerCase("en")))) {
    findings.push(finding("NAME_VARIANT_CLASSIFICATION_REQUIRES_DISTINCT_ALIAS"));
  }

  const evidence = decision?.evidence ?? [];
  validateEvidence(evidence, level, review.status === "APPROVED", findings);
  const evidenceItems = Array.isArray(evidence) ? evidence : [];

  if (classification === "STATUTORY_CHANGE" && review.status === "APPROVED") {
    const change = decision?.statutoryChange ?? {};
    if (!nonBlank(change.instrumentTitle) || !isHttps(change.sourceUrl) ||
        !nonBlank(change.effectiveDate) || !nonBlank(change.rationale)) {
      findings.push(finding("STATUTORY_CHANGE_REQUIRES_LEGAL_INSTRUMENT_AND_EFFECTIVE_DATE"));
    }
    if (!evidenceItems.some(item => item?.supports?.includes("LEGAL_EFFECT"))) {
      findings.push(finding("STATUTORY_LEGAL_EFFECT_EVIDENCE_MISSING"));
    }
  }

  if (!REVIEW_STATUSES.has(review.status)) {
    findings.push(finding("REVIEW_STATUS_INVALID", { actual: review.status ?? null }));
  }
  if (review.status === "APPROVED") {
    if (!hasCorroboratingSource) findings.push(finding("APPROVAL_REQUIRES_CORROBORATING_SOURCE"));
    if (!nonBlank(review.reviewerUserId) || !nonBlank(review.reviewedAt) ||
        Number.isNaN(Date.parse(review.reviewedAt)) || !nonBlank(review.rationale)) {
      findings.push(finding("APPROVAL_REVIEWER_TIMESTAMP_AND_RATIONALE_REQUIRED"));
    }
    if (SPATIAL_CONFLICT_STATUSES.has(spatial.status) &&
        !APPROVABLE_SPATIAL_DISPOSITIONS.has(review.spatialConflictDisposition)) {
      findings.push(finding("SPATIAL_CONFLICT_DISPOSITION_REQUIRED"));
    }
    if (spatial.status === "NOT_ASSESSED" || spatial.status === "NOT_COMPARABLE") {
      findings.push(finding("APPROVAL_REQUIRES_COMPARABLE_SPATIAL_ASSESSMENT"));
    }
    if (classification === "UNRESOLVED_IDENTITY" || spatial.status === "POSSIBLE_LABEL_INVERSION") {
      findings.push(finding("UNRESOLVED_OR_POSSIBLE_INVERSION_CANNOT_BE_APPROVED"));
    }
    if (classification === "SPATIAL_CONFLICT" &&
        !APPROVABLE_SPATIAL_DISPOSITIONS.has(review.spatialConflictDisposition)) {
      findings.push(finding("SPATIAL_CONFLICT_CANNOT_BE_APPROVED_WITHOUT_DISPOSITION"));
    }
  } else if (review.status === "REJECTED") {
    if (!nonBlank(review.reviewerUserId) || !nonBlank(review.reviewedAt) ||
        Number.isNaN(Date.parse(review.reviewedAt)) || !nonBlank(review.rationale)) {
      findings.push(finding("REJECTION_REVIEWER_TIMESTAMP_AND_RATIONALE_REQUIRED"));
    }
  } else if (review.status === "UNRESOLVED") {
    if (!nonBlank(review.reviewerUserId) || !nonBlank(review.reviewedAt) ||
        Number.isNaN(Date.parse(review.reviewedAt)) || !nonBlank(review.rationale)) {
      findings.push(finding("UNRESOLVED_REVIEWER_TIMESTAMP_AND_RATIONALE_REQUIRED"));
    }
  } else if (review.status === "PENDING") {
    if (review.reviewerUserId || review.reviewedAt) {
      findings.push(finding("NON_FINAL_REVIEW_MUST_NOT_CLAIM_REVIEW_COMPLETION"));
    }
  }

  return {
    reportType: "NIGERIA_CROSSWALK_DECISION_VALIDATION",
    schemaVersion: 1,
    outcome: findings.length ? "REVIEW_REQUIRED" : "DECISION_STRUCTURE_VALID",
    identityVerified: false,
    approvalGranted: false,
    findings,
    limitations: [
      "A structurally valid decision is not itself approved or identity-verified.",
      "Evidence publisher independence, authority, factual accuracy, and legal effect require human assessment.",
      "A source-name match is never sufficient by itself to establish geographic identity.",
    ],
  };
}

export function validateNigeriaCrosswalkDecisionRegister(register, expectedInventory = {}) {
  const findings = [];
  const entries = Array.isArray(register?.entries) ? register.entries : [];
  const sourceKeys = new Set();
  const approvedTargets = new Set();
  const accounted = new Map();

  if (register?.reportType !== "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER") {
    findings.push(finding("REGISTER_REPORT_TYPE_INVALID"));
  }
  if (register?.schemaVersion !== 1) findings.push(finding("REGISTER_SCHEMA_VERSION_UNSUPPORTED"));

  const stateDecisionsBySourceFeature = new Map();
  for (const entry of entries.filter(item => item?.level === "STATE")) {
    for (const item of [entry.source, entry.corroboratingSource]) {
      if (item?.datasetKey && item?.featureId) {
        stateDecisionsBySourceFeature.set(`${item.datasetKey}:STATE:${item.featureId}`, entry);
      }
    }
  }

  for (const [index, entry] of entries.entries()) {
    const validation = validateNigeriaCrosswalkDecision(entry);
    for (const item of validation.findings) findings.push({ ...item, entryIndex: index });

    if (entry?.level === "LGA") {
      const sourceParentKey = `${entry.source?.datasetKey}:STATE:${entry.source?.parentFeatureId}`;
      const sourceParent = stateDecisionsBySourceFeature.get(sourceParentKey);
      const hasCorroboratingSource = Boolean(entry.corroboratingSource?.datasetKey && entry.corroboratingSource?.featureId);
      const corroboratingParentKey = hasCorroboratingSource
        ? `${entry.corroboratingSource.datasetKey}:STATE:${entry.corroboratingSource.parentFeatureId}`
        : null;
      const corroboratingParent = corroboratingParentKey
        ? stateDecisionsBySourceFeature.get(corroboratingParentKey)
        : null;
      if (!sourceParent || (hasCorroboratingSource && !corroboratingParent)) {
        findings.push(finding("LGA_PARENT_STATE_DECISION_MISSING", {
          entryIndex: index,
          sourceParentKey,
          corroboratingParentKey,
        }));
      } else {
        if ((hasCorroboratingSource && sourceParent !== corroboratingParent) ||
            (entry.canonical?.stateId && sourceParent.canonical?.stateId !== entry.canonical.stateId)) {
          findings.push(finding("LGA_PARENT_STATE_CROSSWALK_MISMATCH", { entryIndex: index }));
        }
        const sourceParentIdentity = [sourceParent.source, sourceParent.corroboratingSource]
          .find(item => item?.datasetKey === entry.source?.datasetKey);
        const corroboratingParentIdentity = hasCorroboratingSource
          ? [corroboratingParent.source, corroboratingParent.corroboratingSource]
            .find(item => item?.datasetKey === entry.corroboratingSource?.datasetKey)
          : null;
        if (!sourceParentIdentity ||
            sourceParentIdentity.code !== entry.source?.parentCode ||
            (hasCorroboratingSource &&
              (!corroboratingParentIdentity ||
                corroboratingParentIdentity.code !== entry.corroboratingSource?.parentCode))) {
          findings.push(finding("LGA_PARENT_SOURCE_CODE_MISMATCH", { entryIndex: index }));
        }
        if (entry.decision?.status === "APPROVED" &&
            sourceParent.decision?.status !== "APPROVED") {
          findings.push(finding("APPROVED_LGA_REQUIRES_APPROVED_PARENT_STATE", { entryIndex: index }));
        }
      }
    }

    for (const item of [entry?.source, entry?.corroboratingSource]) {
      if (!item?.datasetKey || !item?.featureId) continue;
      const key = `${item.datasetKey}:${entry.level}:${item.featureId}`;
      if (sourceKeys.has(key)) findings.push(finding("SOURCE_FEATURE_HAS_MULTIPLE_DECISIONS", { key }));
      sourceKeys.add(key);
      accounted.set(item.datasetKey, (accounted.get(item.datasetKey) ?? 0) + 1);
    }

    if (entry?.decision?.status === "APPROVED") {
      const target = entry.level === "STATE"
        ? `STATE:${entry.canonical?.stateId}`
        : `LGA:${entry.canonical?.lgaId}`;
      if (approvedTargets.has(target)) findings.push(finding("CANONICAL_TARGET_HAS_MULTIPLE_APPROVED_SOURCES", { target }));
      approvedTargets.add(target);
    }
  }

  for (const [datasetKey, expected] of Object.entries(expectedInventory)) {
    const actual = accounted.get(datasetKey) ?? 0;
    if (actual !== expected) findings.push(finding("SOURCE_INVENTORY_NOT_FULLY_ACCOUNTED_FOR", {
      datasetKey, expected, actual,
    }));
  }

  return {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER_VALIDATION",
    schemaVersion: 1,
    outcome: findings.length ? "REVIEW_REQUIRED" : "REGISTER_STRUCTURE_VALID",
    identityVerified: false,
    approvalGranted: false,
    counts: {
      decisions: entries.length,
      approved: entries.filter(entry => entry?.decision?.status === "APPROVED").length,
      unresolved: entries.filter(entry => entry?.decision?.status === "UNRESOLVED").length,
      pending: entries.filter(entry => entry?.decision?.status === "PENDING").length,
      findings: findings.length,
    },
    findings,
  };
}

export const NIGERIA_CROSSWALK_DECISION_VALUES = Object.freeze({
  classifications: [...CLASSIFICATIONS],
  spatialStatuses: [...SPATIAL_STATUSES],
  reviewStatuses: [...REVIEW_STATUSES],
});
