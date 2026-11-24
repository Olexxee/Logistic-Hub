import test from "node:test";
import assert from "node:assert/strict";
import {
  validateNigeriaCrosswalkDecision,
  validateNigeriaCrosswalkDecisionRegister,
} from "../src/modules/geography/nigeria-crosswalk-adjudication.js";


function makeStateDecision(status = "PENDING") {
  return {
    schemaVersion: 1,
    level: "STATE",
    classification: "EXACT_NAME_AND_HIERARCHY",
    source: {
      datasetKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      featureId: "grid-state-1",
      code: "GRID3-OS",
      name: "Osun",
    },
    corroboratingSource: {
      datasetKey: "OCHA_NGA_COD_AB",
      featureId: "ocha-state-1",
      code: "NG030",
      name: "Osun",
    },
    canonical: { stateId: "canonical-state-osun", stateName: "Osun" },
    nameVariants: [],
    spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.98 },
    evidence: [{
      title: "State identity reference",
      publisher: "Publisher A",
      url: "https://example.gov.ng/states",
      evidenceType: "OFFICIAL_LIST",
      supports: ["IDENTITY"],
      relevanceRationale: "Identifies the State.",
    }],
    decision: status === "APPROVED" ? {
      status,
      reviewerUserId: "reviewer-state",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "State identity reviewed.",
      spatialConflictDisposition: null,
    } : {
      status,
      reviewerUserId: null,
      reviewedAt: null,
      rationale: null,
      spatialConflictDisposition: null,
    },
  };
}

function makeDecision(overrides = {}) {
  return {
    schemaVersion: 1,
    level: "LGA",
    classification: "EXACT_NAME_AND_HIERARCHY",
    source: {
      datasetKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      featureId: "grid-lga-1",
      code: "GRID3-001",
      name: "Ife Central",
      parentFeatureId: "grid-state-1",
      parentCode: "GRID3-OS",
      parentName: "Osun",
    },
    corroboratingSource: {
      datasetKey: "OCHA_NGA_COD_AB",
      featureId: "ocha-lga-1",
      code: "NG030001",
      name: "Ife Central",
      parentFeatureId: "ocha-state-1",
      parentCode: "NG030",
      parentName: "Osun",
    },
    canonical: {
      stateId: "canonical-state-osun",
      stateName: "Osun",
      lgaId: "canonical-lga-ife-central",
      lgaName: "Ife Central",
      parentStateId: "canonical-state-osun",
    },
    nameVariants: [],
    spatialAssessment: {
      status: "CONSISTENT",
      overlapRatio: 0.97,
      findingReference: "spatial-audit:ife-central",
      rationale: "The source polygons have strong reciprocal overlap.",
    },
    evidence: [
      {
        title: "Official administrative listing",
        publisher: "Publisher A",
        url: "https://example.gov.ng/admin-list",
        evidenceType: "OFFICIAL_LIST",
        supports: ["IDENTITY", "PARENT_STATE"],
        relevanceRationale: "Identifies the LGA and its parent State.",
      },
      {
        title: "Independent administrative reference",
        publisher: "Publisher B",
        url: "https://example.org/admin-reference",
        evidenceType: "ADMINISTRATIVE_REFERENCE",
        supports: ["IDENTITY", "PARENT_STATE"],
        relevanceRationale: "Independently corroborates the administrative identity.",
      },
    ],
    decision: {
      status: "PENDING",
      reviewerUserId: null,
      reviewedAt: null,
      rationale: null,
      spatialConflictDisposition: null,
    },
    ...overrides,
  };
}

test("accepts a structurally complete pending dual-source decision without approving it", () => {
  const result = validateNigeriaCrosswalkDecision(makeDecision());
  assert.equal(result.outcome, "DECISION_STRUCTURE_VALID");
  assert.equal(result.identityVerified, false);
  assert.equal(result.approvalGranted, false);
  assert.equal(result.findings.length, 0);
});

test("rejects a cross-source record that reuses the same dataset namespace", () => {
  const decision = makeDecision();
  decision.corroboratingSource.datasetKey = decision.source.datasetKey;
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "CROSS_SOURCE_DATASETS_MUST_BE_DISTINCT"));
});

test("requires LGA parent identity and canonical parent consistency", () => {
  const decision = makeDecision();
  decision.source.parentCode = null;
  decision.canonical.parentStateId = "different-state";
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "LGA_SOURCE_PARENT_IDENTITY_INCOMPLETE"));
  assert.ok(result.findings.some(item => item.code === "CANONICAL_PARENT_STATE_MISMATCH"));
});

test("requires multilingual or alternate-name metadata for name-variant classification", () => {
  const decision = makeDecision({ classification: "NAME_VARIANT" });
  let result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "NAME_VARIANT_CLASSIFICATION_REQUIRES_DISTINCT_ALIAS"));
  decision.nameVariants = [{
    value: "Ife Agbedemeji",
    languageTag: "yo",
    script: "Latn",
    publisher: "Local government source",
    sourceUrl: "https://example.gov.ng/names",
  }];
  result = validateNigeriaCrosswalkDecision(decision);
  assert.equal(result.findings.length, 0);
});

test("requires a legal instrument, effective date and legal-effect evidence before statutory approval", () => {
  const decision = makeDecision({
    classification: "STATUTORY_CHANGE",
    decision: {
      status: "APPROVED",
      reviewerUserId: "reviewer-1",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "Attempted statutory approval.",
      spatialConflictDisposition: null,
    },
  });
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "STATUTORY_CHANGE_REQUIRES_LEGAL_INSTRUMENT_AND_EFFECTIVE_DATE"));
  assert.ok(result.findings.some(item => item.code === "STATUTORY_LEGAL_EFFECT_EVIDENCE_MISSING"));
});

test("blocks approval for possible label inversions and unresolved spatial conflicts", () => {
  const decision = makeDecision({
    classification: "SPATIAL_CONFLICT",
    spatialAssessment: {
      status: "POSSIBLE_LABEL_INVERSION",
      findingReference: "spatial-audit:kaduna-pair-01",
      rationale: "Reciprocal spatial overlap favors the opposite labels.",
    },
    decision: {
      status: "APPROVED",
      reviewerUserId: "reviewer-1",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "Attempted approval.",
      spatialConflictDisposition: null,
    },
  });
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "UNRESOLVED_OR_POSSIBLE_INVERSION_CANNOT_BE_APPROVED"));
  assert.ok(result.findings.some(item => item.code === "SPATIAL_CONFLICT_DISPOSITION_REQUIRED"));
});

test("requires independent publishers and spatial assessment before approval", () => {
  const decision = makeDecision();
  decision.evidence = [decision.evidence[0], { ...decision.evidence[1], publisher: " publisher a " }];
  decision.spatialAssessment = { status: "NOT_ASSESSED" };
  decision.decision = {
    status: "APPROVED",
    reviewerUserId: "reviewer-1",
    reviewedAt: "2026-11-22T12:00:00.000Z",
    rationale: "Evidence reviewed.",
    spatialConflictDisposition: null,
  };
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "LGA_INDEPENDENT_PUBLISHER_COUNT_INSUFFICIENT"));
  assert.ok(result.findings.some(item => item.code === "APPROVAL_REQUIRES_COMPARABLE_SPATIAL_ASSESSMENT"));
});

test("accepts a fully documented approval only when all review gates pass", () => {
  const decision = makeDecision();
  decision.decision = {
    status: "APPROVED",
    reviewerUserId: "reviewer-1",
    reviewedAt: "2026-11-22T12:00:00.000Z",
    rationale: "Independent identity, parent-State and spatial evidence reviewed.",
    spatialConflictDisposition: null,
  };
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.equal(result.findings.length, 0);
  assert.equal(result.approvalGranted, false);
});

test("requires explicit statutory evidence and multilingual aliases without treating names as identity", () => {
  const decision = makeDecision();
  decision.identityVerified = true;
  decision.approvalGranted = true;
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.equal(result.identityVerified, false);
  assert.equal(result.approvalGranted, false);
});

test("audits duplicate source decisions and duplicate approved canonical targets", () => {
  const first = makeDecision();
  first.decision = {
    status: "APPROVED",
    reviewerUserId: "reviewer-1",
    reviewedAt: "2026-11-22T12:00:00.000Z",
    rationale: "Reviewed.",
    spatialConflictDisposition: null,
  };
  const second = makeDecision({
    source: { ...first.source, featureId: "grid-lga-2" },
    corroboratingSource: { ...first.corroboratingSource, featureId: "ocha-lga-2" },
    decision: { ...first.decision, reviewerUserId: "reviewer-2" },
  });
  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [first, second],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 2,
    OCHA_NGA_COD_AB: 2,
  });
  assert.ok(result.findings.some(item => item.code === "CANONICAL_TARGET_HAS_MULTIPLE_APPROVED_SOURCES"));
  assert.equal(result.counts.approved, 2);
});

test("requires every expected source feature to be accounted for", () => {
  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [makeDecision()],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 2,
    OCHA_NGA_COD_AB: 2,
  });
  assert.ok(result.findings.some(item => item.code === "SOURCE_INVENTORY_NOT_FULLY_ACCOUNTED_FOR"));
});

test("allows a documented material divergence only with an explicit accepted disposition", () => {
  const decision = makeDecision({
    classification: "SPATIAL_CONFLICT",
    spatialAssessment: {
      status: "MATERIAL_DIVERGENCE",
      findingReference: "spatial-audit:source-vintage-01",
      rationale: "The source boundary vintages differ materially.",
    },
    decision: {
      status: "APPROVED",
      reviewerUserId: "reviewer-1",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "Authoritative administrative evidence resolves the identity despite the documented source-vintage difference.",
      spatialConflictDisposition: "DOCUMENTED_SOURCE_VINTAGE_DIFFERENCE",
    },
  });
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.equal(result.findings.length, 0);
  assert.equal(result.identityVerified, false);
  assert.equal(result.approvalGranted, false);
});

test("allows blank evidence on pending candidates without treating them as approval-ready", () => {
  const decision = makeDecision();
  decision.evidence = [];
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.equal(result.outcome, "DECISION_STRUCTURE_VALID");
  assert.equal(result.identityVerified, false);
  assert.equal(result.approvalGranted, false);
});

test("requires reviewer attribution and rationale for an explicitly unresolved identity", () => {
  const decision = makeDecision({
    classification: "UNRESOLVED_IDENTITY",
    decision: {
      status: "UNRESOLVED",
      reviewerUserId: null,
      reviewedAt: null,
      rationale: null,
      spatialConflictDisposition: null,
    },
  });
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "UNRESOLVED_REVIEWER_TIMESTAMP_AND_RATIONALE_REQUIRED"));
});

test("requires a paired parent-State decision for every LGA and preserves the same canonical parent", () => {
  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [makeStateDecision(), makeDecision()],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 2,
    OCHA_NGA_COD_AB: 2,
  });
  assert.equal(result.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(result.findings.length, 0);
});

test("does not allow an approved LGA under a pending parent-State mapping", () => {
  const lga = makeDecision({
    decision: {
      status: "APPROVED",
      reviewerUserId: "reviewer-lga",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "LGA evidence reviewed.",
      spatialConflictDisposition: null,
    },
  });
  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [makeStateDecision("PENDING"), lga],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register);
  assert.ok(result.findings.some(item => item.code === "APPROVED_LGA_REQUIRES_APPROVED_PARENT_STATE"));
});

test("does not allow a name-variant pair to be mislabeled as an exact-name match", () => {
  const decision = makeDecision();
  decision.corroboratingSource.name = "Ife North";
  const result = validateNigeriaCrosswalkDecision(decision);
  assert.ok(result.findings.some(item => item.code === "EXACT_NAME_CLASSIFICATION_LABELS_DO_NOT_MATCH"));
});

test("accounts for unmatched source features as unresolved one-sided records", () => {
  const state = makeStateDecision();
  delete state.corroboratingSource;
  state.classification = "UNRESOLVED_IDENTITY";
  state.spatialAssessment = { status: "NOT_COMPARABLE" };

  const lga = makeDecision();
  delete lga.corroboratingSource;
  lga.classification = "UNRESOLVED_IDENTITY";
  lga.spatialAssessment = { status: "NOT_COMPARABLE" };
  lga.evidence = [];

  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [state, lga],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 2,
    OCHA_NGA_COD_AB: 0,
  });
  assert.equal(result.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(result.findings.length, 0);
});

test("validates an OCHA-only LGA against the OCHA side of its paired parent State", () => {
  const state = makeStateDecision();
  const lga = makeDecision();
  lga.source = lga.corroboratingSource;
  delete lga.corroboratingSource;
  lga.classification = "UNRESOLVED_IDENTITY";
  lga.spatialAssessment = { status: "NOT_COMPARABLE" };
  lga.evidence = [];
  const result = validateNigeriaCrosswalkDecisionRegister({
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [state, lga],
  }, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 1,
    OCHA_NGA_COD_AB: 2,
  });
  assert.equal(result.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(result.findings.some(item => item.code === "LGA_PARENT_SOURCE_CODE_MISMATCH"), false);
});

test("accepts an approved LGA only when its paired parent State is also approved", () => {
  const state = makeStateDecision("APPROVED");
  const lga = makeDecision({
    decision: {
      status: "APPROVED",
      reviewerUserId: "reviewer-lga",
      reviewedAt: "2026-11-22T12:00:00.000Z",
      rationale: "LGA identity, parent-State and spatial evidence reviewed.",
      spatialConflictDisposition: null,
    },
  });
  const register = {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    entries: [state, lga],
  };
  const result = validateNigeriaCrosswalkDecisionRegister(register, {
    GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 2,
    OCHA_NGA_COD_AB: 2,
  });
  assert.equal(result.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(result.counts.approved, 2);
  assert.equal(result.findings.length, 0);
});
