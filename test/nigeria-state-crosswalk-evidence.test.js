import test from "node:test";
import assert from "node:assert/strict";
import {
  attachNigeriaStateCrosswalkEvidence,
  NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES,
} from "../src/modules/geography/nigeria-state-crosswalk-evidence.js";

const GRID3 = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const OCHA = "OCHA_NGA_COD_AB_V01";

function fixture() {
  const states = Array.from({ length: 37 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    const name = `Example State ${number}`;
    return {
      schemaVersion: 1,
      level: "STATE",
      classification: "EXACT_NAME_AND_HIERARCHY",
      source: {
        datasetKey: GRID3,
        featureId: `g-state-${number}`,
        code: `G${number}`,
        name,
        parentFeatureId: null,
        parentCode: null,
        parentName: null,
      },
      corroboratingSource: {
        datasetKey: OCHA,
        featureId: `o-state-${number}`,
        code: `NG${number}`,
        name,
        parentFeatureId: null,
        parentCode: null,
        parentName: null,
      },
      canonical: {
        stateId: `canonical-state-${number}`,
        stateName: name,
      },
      nameVariants: [],
      spatialAssessment: {
        status: "CONSISTENT",
        overlapRatio: 0.95,
        metric: "INTERSECTION_OVER_UNION",
        findingReference: `state:${number}`,
        rationale: "Fixture screening result only.",
      },
      evidence: [],
      decision: {
        status: "PENDING",
        reviewerUserId: null,
        reviewedAt: null,
        rationale: null,
      },
    };
  });

  const firstState = states[0];
  const lga = {
    schemaVersion: 1,
    level: "LGA",
    classification: "EXACT_NAME_AND_HIERARCHY",
    source: {
      datasetKey: GRID3,
      featureId: "g-lga-1",
      code: "G-L01",
      name: "Example LGA",
      parentFeatureId: firstState.source.featureId,
      parentCode: firstState.source.code,
      parentName: firstState.source.name,
    },
    corroboratingSource: {
      datasetKey: OCHA,
      featureId: "o-lga-1",
      code: "NG001001",
      name: "Example LGA",
      parentFeatureId: firstState.corroboratingSource.featureId,
      parentCode: firstState.corroboratingSource.code,
      parentName: firstState.corroboratingSource.name,
    },
    canonical: {
      stateId: firstState.canonical.stateId,
      parentStateId: firstState.canonical.stateId,
      lgaId: "canonical-lga-1",
      lgaName: "Example LGA",
    },
    nameVariants: [],
    spatialAssessment: {
      status: "CONSISTENT",
      overlapRatio: 0.95,
      metric: "INTERSECTION_OVER_UNION",
    },
    evidence: [],
    decision: {
      status: "PENDING",
      reviewerUserId: null,
      reviewedAt: null,
      rationale: null,
    },
  };

  return {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    generatedAt: "2026-11-23T00:00:00.000Z",
    entries: [...states, lga],
  };
}

const inventory = {
  [GRID3]: 38,
  [OCHA]: 38,
};

test("attaches source-backed evidence to all 37 State decisions without approving them", () => {
  const result = attachNigeriaStateCrosswalkEvidence(fixture(), {
    expectedInventory: inventory,
  });
  const states = result.register.entries.filter(entry => entry.level === "STATE");
  const lgas = result.register.entries.filter(entry => entry.level === "LGA");

  assert.equal(result.report.outcome, "STATE_EVIDENCE_ATTACHED_PENDING_HUMAN_DECISION");
  assert.equal(states.length, 37);
  assert.equal(result.report.counts.stateEvidenceItems, 185);
  assert.ok(states.every(entry => entry.evidence.length === 5));
  assert.ok(states.every(entry => entry.evidence.some(item => item.supports.includes("IDENTITY"))));
  assert.ok(states.every(entry => entry.decision.status === "PENDING"));
  assert.equal(result.report.validation.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(result.report.validation.counts.approved, 0);
  assert.equal(result.report.validation.counts.pending, 38);
  assert.equal(result.report.safety.databaseMutationPerformed, false);
  assert.equal(result.report.safety.mappingsPersisted, false);
  assert.equal(result.report.safety.approvalGranted, false);
  assert.deepEqual(lgas[0], fixture().entries[37]);
});

test("uses feature-specific GRID3 and OCHA source locators plus constitutional identity evidence", () => {
  const result = attachNigeriaStateCrosswalkEvidence(fixture(), {
    expectedInventory: inventory,
  });
  const first = result.register.entries[0];
  const urls = first.evidence.map(item => item.url);

  assert.ok(urls.includes(NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES.constitution.url));
  assert.ok(urls.some(url => url.includes("uniq_id%3Dg-state-01")));
  assert.ok(urls.some(url => url.includes("fid%3Do-state-01")));
});

test("is idempotent when the evidence attachment is rerun", () => {
  const first = attachNigeriaStateCrosswalkEvidence(fixture(), {
    expectedInventory: inventory,
  });
  const second = attachNigeriaStateCrosswalkEvidence(first.register, {
    expectedInventory: inventory,
  });
  assert.deepEqual(second.register, first.register);
});

test("rejects any State decision that is no longer pending", () => {
  const register = fixture();
  register.entries[0].decision.status = "APPROVED";
  assert.throws(
    () => attachNigeriaStateCrosswalkEvidence(register, { expectedInventory: inventory }),
    /remain PENDING/,
  );
});


test("recognizes FCT and Federal Capital Territory as the same canonical administrative entity", () => {
  const register = fixture();
  const fct = register.entries[0];
  fct.source.name = "Fct";
  fct.corroboratingSource.name = "Federal Capital Territory";
  fct.canonical.stateName = "Federal Capital Territory";
  register.entries.at(-1).source.parentName = "Fct";
  register.entries.at(-1).corroboratingSource.parentName = "FCT";

  const result = attachNigeriaStateCrosswalkEvidence(register, {
    expectedInventory: inventory,
  });

  assert.equal(result.report.outcome, "STATE_EVIDENCE_ATTACHED_PENDING_HUMAN_DECISION");
  assert.equal(result.register.entries[0].decision.status, "PENDING");
  assert.equal(result.register.entries[0].canonical.stateName, "Federal Capital Territory");
  assert.equal(result.report.validation.outcome, "REGISTER_STRUCTURE_VALID");
});

test("recognizes the GRID3 Fct label against the OCHA Federal Capital Territory label", () => {
  const register = fixture();
  const fct = register.entries[0];
  fct.source.name = "Fct";
  fct.corroboratingSource.name = "Federal Capital Territory";
  fct.canonical.stateName = "Federal Capital Territory";
  register.entries.at(-1).source.parentName = "Fct";
  register.entries.at(-1).corroboratingSource.parentName = "Federal Capital Territory";

  const result = attachNigeriaStateCrosswalkEvidence(register, {
    expectedInventory: inventory,
  });

  assert.equal(result.report.outcome, "STATE_EVIDENCE_ATTACHED_PENDING_HUMAN_DECISION");
  assert.equal(result.register.entries[0].decision.status, "PENDING");
  assert.equal(result.report.validation.outcome, "REGISTER_STRUCTURE_VALID");
});

test("rejects mismatched source labels or canonical State labels", () => {
  const register = fixture();
  register.entries[0].corroboratingSource.name = "Different State";
  assert.throws(
    () => attachNigeriaStateCrosswalkEvidence(register, { expectedInventory: inventory }),
    /incomplete or inconsistent/,
  );
});

test("rejects duplicate canonical State targets", () => {
  const register = fixture();
  register.entries[1].canonical.stateId = register.entries[0].canonical.stateId;
  assert.throws(
    () => attachNigeriaStateCrosswalkEvidence(register, { expectedInventory: inventory }),
    /duplicate source features or canonical State targets/,
  );
});

test("rejects a State with a material spatial conflict from the standard evidence path", () => {
  const register = fixture();
  register.entries[0].spatialAssessment.status = "MATERIAL_DIVERGENCE";
  assert.throws(
    () => attachNigeriaStateCrosswalkEvidence(register, { expectedInventory: inventory }),
    /manual review required/,
  );
});
