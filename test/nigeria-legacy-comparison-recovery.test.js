import test from "node:test";
import assert from "node:assert/strict";
import { buildLegacyNigeriaComparisonRecovery } from "../src/modules/geography/nigeria-legacy-comparison-recovery.js";

const hashes = {
  states: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
  lgas: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
};
const fixture = {
  stateFeatureCollection: { type: "FeatureCollection", features: [
    { properties: { uniq_id: "S1", statename: "Abia", statecode: "AB" } },
    { properties: { uniq_id: "S2", statename: "Osun" } },
  ] },
  lgaFeatureCollection: { type: "FeatureCollection", features: [
    { properties: { uniq_id: "L1", statename: "Abia", statecode: "AB", lganame: "Aba North", lgacode: "AB-01" } },
    { properties: { uniq_id: "L2", statename: "Osun", lganame: "Ayedire" } },
  ] },
  manifest: { dataset: "GRID3 Nigeria", retrievedAt: "2026-11-18T05:12:33.713Z", files: {
    states: { sha256: hashes.states }, lgas: { sha256: hashes.lgas },
  } },
  countries: [{ id: "NG", code: "NG", name: "Nigeria" }],
  states: [
    { id: "ST1", countryId: "NG", name: "Abia", code: "AB" },
    { id: "ST2", countryId: "NG", name: "Osun", code: "OS" },
  ],
  lgas: [
    { id: "LG1", stateId: "ST1", name: "Aba North", code: "AB-01" },
    { id: "LG2", stateId: "ST2", name: "Aiyedire", code: "OS-01" },
  ],
};

test("reconstructs unique historical name matches as explicitly unverified candidates", () => {
  const report = buildLegacyNigeriaComparisonRecovery(fixture);
  assert.equal(report.counts.reconstructedStateCandidates, 2);
  assert.equal(report.counts.reconstructedLgaCandidates, 1);
  assert.equal(report.counts.unresolvedSourceLgas, 1);
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").canonicalRecordId, "LG1");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").sourceCode, "AB-01");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").canonicalCode, "AB-01");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").sourceParentCode, "AB");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").sourceParentFeatureId, "S1");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "S1").sourceCode, "AB");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").status, "LEGACY_NAME_MATCH_UNVERIFIED");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L2").status, "UNRESOLVED");
  assert.equal(report.safety.crosswalkGenerated, false);
  assert.equal(report.safety.mappingsApproved, false);
  assert.equal(report.safety.databaseMutationPerformed, false);
});

test("fails closed when the downloaded GRID3 snapshot differs from the historical report", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    manifest: { ...fixture.manifest, files: { ...fixture.manifest.files, lgas: { sha256: "different" } } },
  });
  assert.ok(report.findings.some(item => item.code === "HISTORICAL_SOURCE_SNAPSHOT_MISMATCH"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects ambiguous source and canonical identities rather than selecting the first", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    stateFeatureCollection: { type: "FeatureCollection", features: [
      ...fixture.stateFeatureCollection.features,
      { properties: { uniq_id: "S3", statename: "Abia" } },
    ] },
    lgaFeatureCollection: { type: "FeatureCollection", features: [
      ...fixture.lgaFeatureCollection.features,
      { properties: { uniq_id: "L3", statename: "Abia", lganame: "Aba North" } },
    ] },
  });
  assert.equal(report.rows.find(row => row.sourceFeatureId === "S1").status, "UNRESOLVED");
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").status, "UNRESOLVED");
  assert.ok(report.findings.some(item => item.code === "AMBIGUOUS_SOURCE_STATE_NAME"));
  assert.ok(report.findings.some(item => item.code === "AMBIGUOUS_SOURCE_LGA_NAME"));
});

test("does not match an LGA beneath a different canonical parent state", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    lgas: [{ id: "LG1", stateId: "ST2", name: "Aba North", code: "OS-99" }],
  });
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").status, "UNRESOLVED");
  assert.ok(report.findings.some(item => item.code === "CANONICAL_LGA_PARENT_STATE_MISMATCH"));
});

test("does not emit candidates without unique source feature identifiers", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    stateFeatureCollection: { type: "FeatureCollection", features: [
      { properties: { statename: "Abia" } },
      { properties: { uniq_id: "S2", statename: "Osun" } },
    ] },
  });
  assert.equal(report.rows.find(row => row.sourceName === "Abia").status, "UNRESOLVED");
  assert.ok(report.findings.some(item => item.code === "SOURCE_STATE_FEATURE_ID_MISSING"));
});

test("rejects duplicate LGA source feature IDs instead of emitting candidates", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    lgaFeatureCollection: { type: "FeatureCollection", features: [
      ...fixture.lgaFeatureCollection.features,
      { properties: { uniq_id: "L1", statename: "Abia", lganame: "Aba South" } },
    ] },
  });
  assert.equal(report.rows.find(row => row.sourceFeatureId === "L1").status, "UNRESOLVED");
  assert.ok(report.findings.some(item => item.code === "SOURCE_LGA_FEATURE_ID_DUPLICATE"));
});

test("rejects duplicate State source feature IDs instead of emitting candidates", () => {
  const report = buildLegacyNigeriaComparisonRecovery({
    ...fixture,
    stateFeatureCollection: { type: "FeatureCollection", features: [
      ...fixture.stateFeatureCollection.features,
      { properties: { uniq_id: "S1", statename: "Abia" } },
    ] },
  });
  assert.equal(report.rows.find(row => row.sourceFeatureId === "S1").status, "UNRESOLVED");
  assert.ok(report.findings.some(item => item.code === "SOURCE_STATE_FEATURE_ID_DUPLICATE"));
});
