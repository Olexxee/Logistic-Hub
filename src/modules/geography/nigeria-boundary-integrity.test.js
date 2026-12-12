import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildNigeriaBoundaryIntegrityReport } from "./nigeria-boundary-integrity.js";

const stableStringify = (value) => Array.isArray(value) ? `[${value.map(stableStringify).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}` : JSON.stringify(value);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const geometry = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
const dataset = {
  id: "dataset-1",
  sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion: "states-hash-lgas-hash",
  sourceName: "GRID3 Nigeria Operational Administrative Boundaries",
  sourceUrl: "https://grid3.gov.ng/",
  license: "CC BY 4.0",
  attribution: "GRID3 attribution",
  retrievedAt: new Date("2026-11-18T05:47:04.378Z"),
  manifest: { files: { states: { sha256: "states-hash" }, lgas: { sha256: "lgas-hash" } } },
};
function feature(level, sourceFeatureId, sourceCode, parentSourceName = null, parentSourceCode = null) {
  return {
    id: `${level}-${sourceFeatureId}`,
    datasetId: dataset.id,
    level,
    sourceFeatureId,
    sourceName: sourceFeatureId,
    sourceCode,
    parentSourceName,
    parentSourceCode,
    geometry,
    geometrySha256: hash(stableStringify(geometry)),
  };
}
function fixture() {
  return {
    dataset,
    features: [
      feature("STATE", "state-1", "NG-01"),
      ...Array.from({ length: 6 }, (_, i) => feature("LGA", `fct-${i}`, `FCT-${i}`, "FCT", "FCT")),
      ...Array.from({ length: 767 }, (_, i) => feature("LGA", `lga-${i}`, `LGA-${i}`, "Other State", "NG-01")),
    ],
  };
}
const expected = { states: 1, lgas: 773, fctAreaCouncils: 6 };

test("reports a clean persisted snapshot as verified", () => {
  const report = buildNigeriaBoundaryIntegrityReport({ ...fixture(), expected });
  assert.equal(report.outcome, "VERIFIED");
  assert.equal(report.counts.total, 774);
  assert.equal(report.scope.databaseMutationPerformed, false);
});

test("detects a changed stored geometry digest", () => {
  const data = fixture();
  data.features[0].geometrySha256 = "bad";
  const report = buildNigeriaBoundaryIntegrityReport({ ...data, expected });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some((item) => item.code === "GEOMETRY_HASH_MISMATCH"));
});

test("detects duplicate source identity and missing parent source code", () => {
  const data = fixture();
  data.features.push({ ...data.features[0], id: "duplicate" });
  data.features[1].parentSourceCode = null;
  const report = buildNigeriaBoundaryIntegrityReport({ ...data, expected });
  assert.ok(report.findings.some((item) => item.code === "DUPLICATE_SOURCE_FEATURE_ID"));
  assert.ok(report.findings.some((item) => item.code === "PARENT_SOURCE_CODE_MISSING"));
});

test("fails closed when the expected dataset is absent", () => {
  const report = buildNigeriaBoundaryIntegrityReport({ dataset: null, features: [], expected });
  assert.equal(report.outcome, "FAILED");
  assert.equal(report.findings[0].code, "DATASET_NOT_FOUND");
});


import { sha256NormalizedTextLineEndings } from "./grid3-source-integrity.js";

test("normalizes CRLF checkout line endings before verifying pinned source hashes", () => {
  const canonical = [
    '{"type":"FeatureCollection","features":[]}',
    '{"name":"Osun"}',
    "",
  ].join("\n");
  const windows = canonical.replace(/\n/g, "\r\n");
  const expectedHash = hash(canonical);

  assert.equal(sha256NormalizedTextLineEndings(canonical), expectedHash);
  assert.equal(sha256NormalizedTextLineEndings(windows), expectedHash);
  assert.notEqual(hash(windows), expectedHash);
});

test("does not normalize standalone carriage returns or changed source content", () => {
  const canonical = '{"name":"Osun"}\\n';
  const changed = '{"name":"Oyo"}\\r';

  assert.notEqual(
    sha256NormalizedTextLineEndings(changed),
    sha256NormalizedTextLineEndings(canonical)
  );
});
