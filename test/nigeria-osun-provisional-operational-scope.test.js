import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  loadOsunProvisionalCrosswalkArtifacts,
  OSUN_PROVISIONAL_SCOPE,
  prepareOsunProvisionalAdministrativeBoundaries,
} from "../src/modules/geography/nigeria-osun-provisional-operational-scope.js";

const polygon = {
  type: "Polygon",
  coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
};
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometrySha256 = createHash("sha256").update(stable(polygon)).digest("hex");

async function fixture() {
  const artifacts = await loadOsunProvisionalCrosswalkArtifacts();
  const stateRow = artifacts.rows.find(row => row.level === "STATE" && row.source_code === "OS");
  const lgaRows = artifacts.rows.filter(row => row.level === "LGA" && row.source_parent_state_code === "OS");
  const dataset = {
    id: "grid3-pending",
    sourceKey: OSUN_PROVISIONAL_SCOPE.sourceKey,
    sourceVersion: OSUN_PROVISIONAL_SCOPE.sourceVersion,
    verificationStatus: "PENDING",
    license: "CC BY 4.0",
    attribution: "GRID3 Nigeria",
    retrievedAt: new Date("2026-11-01T00:00:00.000Z"),
    manifest: {
      files: {
        states: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[0] },
        lgas: { sha256: OSUN_PROVISIONAL_SCOPE.sourceVersion.split("-")[1] },
      },
    },
  };
  const features = [
    {
      id: "osun-state-feature", datasetId: dataset.id, level: "STATE",
      sourceFeatureId: stateRow.source_feature_id, sourceCode: "OS", sourceName: stateRow.source_name,
      validationStatus: "STRUCTURE_VALIDATED", geometry: polygon, geometrySha256,
    },
    ...lgaRows.map((row, index) => ({
      id: `osun-lga-feature-${index}`, datasetId: dataset.id, level: "LGA",
      sourceFeatureId: row.source_feature_id, sourceCode: row.source_code, sourceName: row.source_name,
      parentSourceCode: "OS", validationStatus: "STRUCTURE_VALIDATED", geometry: polygon, geometrySha256,
    })),
  ];
  const canonicalStates = [{
    id: "canonical-osun", countryId: "nigeria", code: "NG-OS", name: "Osun",
    country: { code: "NG" },
    lgas: lgaRows.map((row, index) => ({
      id: `canonical-lga-${index}`, stateId: "canonical-osun",
      code: row.canonical_code, name: row.canonical_name,
    })),
  }];
  return { dataset, features, canonicalStates, artifacts: { ...artifacts, manifest: structuredClone(artifacts.manifest), rows: artifacts.rows } };
}

test("Osun provisional scope prepares exactly one State and 30 canonical LGA mappings", async () => {
  const input = await fixture();
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "ready");
  assert.equal(prepared.states.length, 1);
  assert.equal(prepared.lgas.length, 30);
  assert.equal(prepared.operationalScope.status, "PROVISIONAL_OPERATIONAL");
  assert.equal(prepared.operationalScope.stateCode, "NG-OS");
  assert.equal(prepared.operationalScope.mappingCount, 31);
  assert.ok(prepared.operationalScope.unresolvedSpatialReviewCount > 0);
});

test("Osun provisional scope does not accept a different source release", async () => {
  const input = await fixture();
  input.dataset.sourceVersion = "different-release";
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_PROVISIONAL_SOURCE_VERSION_MISMATCH");
});

test("Osun provisional scope requires the national dataset to remain pending", async () => {
  const input = await fixture();
  input.dataset.verificationStatus = "VERIFIED";
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_PROVISIONAL_DATASET_STATUS_UNSUPPORTED");
});

test("Osun provisional scope rejects incomplete source-feature coverage", async () => {
  const input = await fixture();
  input.features.pop();
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_SOURCE_LGA_FEATURE_NOT_UNIQUE_OR_VALID");
});

test("Osun provisional scope rejects canonical targets outside Osun", async () => {
  const input = await fixture();
  input.canonicalStates[0].lgas[0].stateId = "another-state";
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_CANONICAL_LGA_TARGET_NOT_FOUND");
});

test("Osun provisional scope rejects an altered manifest integrity record", async () => {
  const input = await fixture();
  input.artifacts.manifest.integrity.provisionalCrosswalkCsv = "0".repeat(64);
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_PROVISIONAL_CROSSWALK_INTEGRITY_INVALID");
});

test("Osun provisional scope rejects altered crosswalk bytes even with an unchanged manifest", async () => {
  const input = await fixture();
  input.artifacts.csv = input.artifacts.csv.replace("Osogbo", "Altered");
  const prepared = prepareOsunProvisionalAdministrativeBoundaries(input);
  assert.equal(prepared.status, "unavailable");
  assert.equal(prepared.reason, "OSUN_PROVISIONAL_CROSSWALK_CSV_HASH_MISMATCH");
});
