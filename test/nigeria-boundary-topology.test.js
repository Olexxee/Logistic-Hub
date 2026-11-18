import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryTopologyReport, NIGERIA_BOUNDARY_TOPOLOGY_VALIDATOR_VERSION } from "../src/modules/geography/nigeria-boundary-topology.js";

const square = { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] };
const dataset = { id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES", sourceVersion: "snapshot-1", sourceName: "GRID3", sourceUrl: "https://grid3.gov.ng/", license: "CC BY 4.0", attribution: "GRID3 attribution", retrievedAt: new Date("2026-11-18T05:47:04.378Z") };
const feature = (level, id, geometry = square) => ({ id: `row-${id}`, level, sourceFeatureId: id, sourceName: id, sourceCode: id, geometry });
const expectedFeatures = () => [
  feature("STATE", "state-1"),
  ...Array.from({ length: 6 }, (_, index) => feature("LGA", `fct-${index}`)),
  ...Array.from({ length: 767 }, (_, index) => feature("LGA", `lga-${index}`)),
];

test("reports a complete valid 37/774 fixture as verified", () => {
  const report = buildNigeriaBoundaryTopologyReport({ dataset, features: expectedFeatures(), expected: { states: 1, lgas: 773 } });
  assert.equal(report.outcome, "VERIFIED");
  assert.equal(report.validatorVersion, NIGERIA_BOUNDARY_TOPOLOGY_VALIDATOR_VERSION);
  assert.deepEqual(report.counts, { states: 1, lgas: 773, total: 774, valid: 774, invalid: 0, unverified: 0 });
  assert.equal(report.scope.databaseMutationPerformed, false);
  assert.equal(report.scope.sourceGeometryModified, false);
});

test("reports self-intersecting rings as invalid without rewriting geometry", () => {
  const bowTie = { type: "Polygon", coordinates: [[[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]]] };
  const rows = expectedFeatures();
  rows[0] = feature("STATE", "state-1", bowTie);
  const report = buildNigeriaBoundaryTopologyReport({ dataset, features: rows, expected: { states: 1, lgas: 773 } });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.equal(report.counts.invalid, 1);
  assert.ok(report.findings.some((finding) => finding.code === "INVALID_GEOMETRY" && finding.sourceFeatureId === "state-1"));
  assert.deepEqual(rows[0].geometry, bowTie);
});

test("does not misclassify validator complexity limits as valid or invalid", () => {
  const positions = Array.from({ length: 2001 }, (_, index) => [index / 10000, (index % 2) / 10000]);
  positions.push(positions[0]);
  const rows = expectedFeatures();
  rows[0] = feature("STATE", "state-1", { type: "Polygon", coordinates: [positions] });
  const report = buildNigeriaBoundaryTopologyReport({ dataset, features: rows, expected: { states: 1, lgas: 773 } });
  assert.equal(report.counts.unverified, 1);
  assert.ok(report.findings.some((finding) => finding.code === "VALIDATION_COMPLEXITY_LIMIT"));
  assert.equal(report.scope.topologyValidated, false);
});

test("fails closed when the dataset is absent", () => {
  const report = buildNigeriaBoundaryTopologyReport({ dataset: null, features: [] });
  assert.equal(report.outcome, "FAILED");
  assert.equal(report.findings[0].code, "DATASET_NOT_FOUND");
});
