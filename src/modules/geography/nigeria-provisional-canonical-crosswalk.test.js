import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buildNigeriaProvisionalCanonicalCrosswalk,
  parseNigeriaCrosswalkCsv,
  serializeNigeriaProvisionalCanonicalCrosswalk,
} from "./nigeria-provisional-canonical-crosswalk.js";

const csv = [
  "source,source_feature_code,source_feature_name,adjudication_priority,reciprocal_different_name_lead,intersection_over_union,source_area_coverage,candidate_ocha_pcode,candidate_ocha_name,candidate_parent_state,match_method",
  'GRID3,1001,"Alpha LGA",P2_MODERATE_IOU_EXACT_NAME,false,0.8,0.9,NG001001,"Alpha LGA",Alpha,NAME_AND_OVERLAP',
].join("\n");
const hash = createHash("sha256").update(csv).digest("hex");
const draft = {
  reportType: "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT",
  source: { sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion: "statehash-lgahash", hashes: { states: "statehash", lgas: "lgahash" } },
  canonical: { name: "Nigeria Administrative Divisions Dataset", version: "2026.06" },
  candidates: [
    { level: "STATE", sourceFeatureId: "S1", sourceCode: "ST", sourceName: "Alpha", candidateCanonicalSourceId: "NG001", candidateCanonicalCode: "NG-AL", candidateCanonicalName: "Alpha", candidateBasis: "LEGACY_NORMALIZED_STATE_NAME_MATCH" },
    { level: "LGA", sourceFeatureId: "L1", sourceCode: "1001", sourceName: "Alpha LGA", sourceParentStateFeatureId: "S1", sourceParentStateCode: "ST", candidateCanonicalSourceId: "NG001001", candidateCanonicalCode: "NG001001", candidateCanonicalName: "Alpha LGA", candidateCanonicalStateSourceId: "NG001", candidateCanonicalStateCode: "NG-AL", candidateBasis: "LEGACY_NORMALIZED_PARENT_AND_LGA_NAME_MATCH" },
  ],
};
const manifest = { integrity: { register_v2: hash } };

test("parses quoted commas and escaped quotes in CSV", () => {
  const parsed = parseNigeriaCrosswalkCsv('a,b\n1,"Two, ""quoted"""');
  assert.deepEqual(parsed, [{ a: "1", b: 'Two, "quoted"' }]);
});

test("builds complete provisional State/LGA mapping and preserves review flags", () => {
  const result = buildNigeriaProvisionalCanonicalCrosswalk({
    candidateDraft: draft, comparisonCsv: csv, comparisonManifest: manifest, expected: { states: 1, lgas: 1 },
  });
  assert.equal(result.counts.totalMappings, 2);
  assert.equal(result.rows[1].canonical_source_id, "NG001001");
  assert.equal(result.rows[1].review_status, "PENDING");
  assert.equal(result.rows[1].operational_use_allowed, "false");
  assert.match(serializeNigeriaProvisionalCanonicalCrosswalk(result.rows), /NG001001/);
});

test("rejects a stale or modified comparison register", () => {
  assert.throws(() => buildNigeriaProvisionalCanonicalCrosswalk({
    candidateDraft: draft, comparisonCsv: csv + "\n", comparisonManifest: manifest, expected: { states: 1, lgas: 1 },
  }), /SHA-256/);
});

test("rejects duplicate canonical targets", () => {
  const invalid = structuredClone(draft);
  invalid.candidates.push({ ...invalid.candidates[1], sourceFeatureId: "L2", sourceCode: "1002" });
  assert.throws(() => buildNigeriaProvisionalCanonicalCrosswalk({
    candidateDraft: invalid, comparisonCsv: csv, comparisonManifest: manifest, expected: { states: 1, lgas: 2 },
  }), /Duplicate canonical LGA target/);
});
