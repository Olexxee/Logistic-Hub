import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaCrosswalkAdjudicationRegister } from "../src/modules/geography/nigeria-crosswalk-candidate-materializer.js";

const SPATIAL_AUDIT_SHA256 = "cfd0c7ff4795cc9e4662862d18a277ae6e27a1560ccde3fc2f59faa205f9045b";
const HASHES = {
  grid3: {
    states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
    lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
  },
  ocha: {
    states: "a3c7b9fc6b69a9cda02ab0f784b5da93f570181bf9b61ffdbd82780d3b2e2307",
    lgas: "a03a17bbc65d8d1bea09d0884c3a104d6b976f6700290596ed33c95a484d2eb9",
  },
};

function fixture() {
  const grid3States = [], ochaStates = [], grid3Lgas = [], ochaLgas = [];
  const candidates = [], stateSpatialRows = [], exactNamePairRows = [], highestOverlapCandidateRows = [], reciprocalDifferentNamePairs = [];
  const stateNames = Array.from({ length: 37 }, (_, i) => `State ${String(i + 1).padStart(2, "0")}`);
  for (let i = 0; i < 37; i += 1) {
    const state = stateNames[i];
    const grid3Id = String(1000 + i), ochaId = String(2000 + i);
    const grid3Code = `G${i + 1}`, ochaCode = `NG${String(i + 1).padStart(3, "0")}`;
    grid3States.push({ type: "Feature", properties: { uniq_id: grid3Id, statecode: grid3Code, statename: state }, geometry: { type: "Polygon", coordinates: [] } });
    ochaStates.push({ type: "Feature", properties: { fid: ochaId, adm1_pcode: ochaCode, adm1_en: state }, geometry: { type: "Polygon", coordinates: [] } });
    candidates.push({
      level: "STATE", sourceFeatureId: grid3Id, candidateCanonicalDatabaseId: `state-db-${i}`,
      candidateCanonicalName: state, candidateCanonicalSourceId: `NGS${i}`, candidateCanonicalCode: `NG-S${i}`,
    });
    stateSpatialRows.push({ state, iou: 0.96 });
  }

  let lgaIndex = 0;
  for (let stateIndex = 0; stateIndex < 37; stateIndex += 1) {
    const count = stateIndex < 34 ? 21 : 20;
    for (let local = 0; local < count; local += 1) {
      const global = lgaIndex++;
      const grid3Id = String(3000 + global), ochaId = String(5000 + global);
      const grid3Code = String(10000 + global), ochaCode = `NG-LGA-${global}`;
      const name = global < 33 ? `GRID3-only-${global}` : `LGA ${global}`;
      const ochaName = global < 33 ? `OCHA-only-${global}` : name;
      const state = stateNames[stateIndex];
      const grid3StateCode = `G${stateIndex + 1}`, ochaStateCode = `NG${String(stateIndex + 1).padStart(3, "0")}`;
      grid3Lgas.push({ type: "Feature", properties: {
        uniq_id: grid3Id, lgacode: grid3Code, lganame: name,
        statecode: grid3StateCode, statename: state,
      }, geometry: { type: "Polygon", coordinates: [] } });
      ochaLgas.push({ type: "Feature", properties: {
        fid: ochaId, adm2_pcode: ochaCode, adm2_en: ochaName,
        adm1_pcode: ochaStateCode, adm1_en: state,
      }, geometry: { type: "Polygon", coordinates: [] } });
      candidates.push({
        level: "LGA", sourceFeatureId: grid3Id,
        candidateCanonicalDatabaseId: `lga-db-${global}`,
        candidateCanonicalName: name, candidateCanonicalSourceId: `NGL${global}`,
        candidateCanonicalCode: `NG-L-${global}`,
        candidateCanonicalStateDatabaseId: `state-db-${stateIndex}`,
        candidateCanonicalStateSourceId: `NGS${stateIndex}`,
        candidateCanonicalStateCode: `NG-S${stateIndex}`,
      });
      if (global >= 33) {
        exactNamePairRows.push({ state, name, iou: global % 2 ? 0.95 : 0.65 });
      }
      highestOverlapCandidateRows.push({
        state, grid3_lga: name, grid3_lgacode: grid3Code,
        ocha_lga: ochaName, ocha_pcode: ochaCode, iou: 0.65,
        same_normalized_name: global >= 33,
      });
      if (global === 33) {
        reciprocalDifferentNamePairs.push({
          state, grid3_lga: name, grid3_lgacode: grid3Code,
          ocha_lga: "LGA 34", ocha_pcode: "NG-LGA-34", iou: 0.72,
        });
      }
      if (global === 34) {
        reciprocalDifferentNamePairs.push({
          state, grid3_lga: name, grid3_lgacode: grid3Code,
          ocha_lga: "LGA 33", ocha_pcode: "NG-LGA-33", iou: 0.73,
        });
      }
    }
  }
  while (reciprocalDifferentNamePairs.length < 37) {
    const n = reciprocalDifferentNamePairs.length;
    reciprocalDifferentNamePairs.push({
      state: stateNames[0], grid3_lga: `diagnostic-grid3-${n}`,
      grid3_lgacode: `diagnostic-code-${n}`, ocha_lga: `diagnostic-ocha-${n}`,
      ocha_pcode: `diagnostic-pcode-${n}`, iou: 0.5,
    });
  }
  assert.equal(lgaIndex, 774);
  const candidateDraft = {
    reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT",
    source: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", hashes: HASHES.grid3 },
    counts: { stateCandidates: 37, lgaCandidates: 774 },
    candidates,
    canonicalDatabaseSnapshot: { sha256: "4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1", counts: { states: 37, lgas: 774 } },
  };
  const spatialAudit = {
    reportType: "GRID3_OCHA_NIGERIA_SPATIAL_RECONCILIATION_AUDIT",
    generatedAt: "2026-11-22T00:00:00.000Z",
    sources: {
      grid3: { stateManifestSha256: HASHES.grid3.states, lgaManifestSha256: HASHES.grid3.lgas },
      ocha: { stateRawSha256: HASHES.ocha.states, lgaRawSha256: HASHES.ocha.lgas },
    },
    internalIntegrity: { allFourLayersHaveValidNonEmptyGeometry: true },
    stateComparison: { matchedPairs: 37, rows: stateSpatialRows },
    lgaComparison: {
      exactNormalizedNamePairs: 741,
      unmatchedNamesEachSource: 33,
      exactNamePairRows,
      highestOverlapCandidateRows,
      reciprocalDifferentNamePairs,
    },
  };
  return {
    grid3States, grid3Lgas, ochaStates, ochaLgas, candidateDraft, spatialAudit,
    spatialAuditSha256: SPATIAL_AUDIT_SHA256,
  };
}

test("materializes paired name leads and one-sided unresolved features without approving", () => {
  const register = buildNigeriaCrosswalkAdjudicationRegister(fixture());
  assert.equal(register.counts.states, 37);
  assert.equal(register.counts.lgas, 807);
  assert.equal(register.counts.pairedStates, 37);
  assert.equal(register.counts.pairedLgas, 741);
  assert.equal(register.counts.oneSidedUnresolved, 66);
  assert.equal(register.counts.spatialConflicts, 371);
  assert.match(register.entries[0].source.geometrySha256, /^[a-f0-9]{64}$/);
  assert.match(register.entries[0].corroboratingSource.geometrySha256, /^[a-f0-9]{64}$/);
  assert.equal(register.validation.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(register.validation.counts.approved, 0);
  assert.equal(register.safety.databaseMutationPerformed, false);
  assert.equal(register.safety.identityVerified, false);
});

test("keeps unmatched source features one-sided even when a highest-overlap lead exists", () => {
  const register = buildNigeriaCrosswalkAdjudicationRegister(fixture());
  const unmatched = register.entries.filter(entry =>
    entry.level === "LGA" && !entry.corroboratingSource);
  assert.equal(unmatched.length, 66);
  assert.ok(unmatched.every(entry => entry.classification === "UNRESOLVED_IDENTITY"));
  assert.ok(unmatched.every(entry => entry.researchNotes.noCounterpartAsserted === true));
  assert.ok(unmatched.some(entry => entry.researchNotes.spatialCandidate !== null));
});

test("rejects source snapshot drift before creating any register", () => {
  const input = fixture();
  input.spatialAudit.sources.ocha.lgaRawSha256 = "0".repeat(64);
  assert.throws(() => buildNigeriaCrosswalkAdjudicationRegister(input), /OCHA lgas spatial-audit source hash mismatch/);
});

test("rejects incomplete source inventories", () => {
  const input = fixture();
  input.ochaLgas.pop();
  assert.throws(() => buildNigeriaCrosswalkAdjudicationRegister(input), /OCHA LGAs: expected 774 features/);
});


test("flags crosswise reciprocal spatial leads as possible label inversions, not approvals", () => {
  const register = buildNigeriaCrosswalkAdjudicationRegister(fixture());
  const inversionEntries = register.entries.filter(entry =>
    entry.level === "LGA" && entry.spatialAssessment.status === "POSSIBLE_LABEL_INVERSION");
  assert.equal(inversionEntries.length, 2);
  assert.ok(inversionEntries.every(entry => entry.classification === "SPATIAL_CONFLICT"));
  assert.ok(inversionEntries.every(entry => entry.researchNotes.reciprocalSpatialCandidate.possibleLabelInversion));
  assert.equal(register.validation.outcome, "REGISTER_STRUCTURE_VALID");
  assert.equal(register.validation.counts.approved, 0);
});
