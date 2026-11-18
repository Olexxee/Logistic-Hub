import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryVerificationReport } from "../src/modules/geography/nigeria-boundary-verification.js";

const square = (x = 0, y = 0) => ({
  type: "Polygon",
  coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]],
});
const feature = (properties, geometry = square()) => ({ type: "Feature", properties, geometry });
const source = { name: "GRID3 Nigeria Operational Administrative Boundaries", version: "2020/2024 source layers", license: "CC BY 4.0" };

function fixture() {
  const countries = [{ id: "ng", code: "NG", name: "Nigeria" }];
  const states = [{ id: "state-a", countryId: "ng", code: "NG-AA", name: "Alpha" }];
  const lgas = [
    { id: "lga-a", stateId: "state-a", code: "NG001001", name: "Central" },
    { id: "lga-b", stateId: "state-a", code: "NG001002", name: "North" },
  ];
  const stateFeatureCollection = { type: "FeatureCollection", features: [feature({ statename: "Alpha", statecode: "AA" })] };
  const lgaFeatureCollection = { type: "FeatureCollection", features: [
    feature({ statename: "Alpha", lganame: "Central", lgacode: "001" }),
    feature({ statename: "Alpha", lganame: "North", lgacode: "002" }),
  ] };
  return { countries, states, lgas, stateFeatureCollection, lgaFeatureCollection, source, expectedStates: 1, expectedLgas: 2, expectedFctAreaCouncils: 0 };
}

test("matches source state and LGA polygons to existing records without changing identifiers", () => {
  const input = fixture();
  const report = buildNigeriaBoundaryVerificationReport(input);
  assert.equal(report.outcome, "IDENTITIES_AND_GEOMETRY_STRUCTURE_MATCHED");
  assert.equal(report.counts.matchedStates, 1);
  assert.equal(report.counts.matchedLgas, 2);
  assert.equal(report.scope.databaseMutationPerformed, false);
  assert.equal(report.scope.existingAdministrativeRecordIdsPreserved, true);
  assert.equal(report.scope.geometryTopologyValidated, false);
});

test("flags a source LGA that cannot be matched under its declared parent state", () => {
  const input = fixture();
  input.lgaFeatureCollection.features[0].properties.statename = "Different State";
  const report = buildNigeriaBoundaryVerificationReport(input);
  assert.ok(report.issues.some(issue => issue.code === "UNMATCHED_SOURCE_LGA_FEATURE"));
});

test("flags duplicate source features and malformed geometry", () => {
  const input = fixture();
  input.lgaFeatureCollection.features.push(input.lgaFeatureCollection.features[0]);
  input.lgaFeatureCollection.features[1].geometry = {
    type: "Polygon",
    coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]],
  };
  const report = buildNigeriaBoundaryVerificationReport(input);
  assert.ok(report.issues.some(issue => issue.code === "DUPLICATE_SOURCE_LGA_FEATURE"));
  assert.ok(report.issues.some(issue => issue.code === "INVALID_LGA_GEOMETRY"));
});

test("recognizes the Federal Capital Territory alias for FCT counts", () => {
  const input = fixture();
  input.lgaFeatureCollection.features = Array.from({ length: 6 }, (_, index) =>
    feature({ statename: "FCT Abuja", lganame: `Council ${index + 1}` }));
  input.expectedLgas = 6;
  input.expectedFctAreaCouncils = 6;
  input.states = [{ id: "fct", countryId: "ng", code: "NG-FCT", name: "Federal Capital Territory" }];
  input.lgas = input.lgaFeatureCollection.features.map((item, index) => ({
    id: `fct-${index}`, stateId: "fct", code: `FCT00${index}`, name: item.properties.lganame,
  }));
  input.stateFeatureCollection.features = [feature({ statename: "Federal Capital Territory", statecode: "FCT" })];
  const report = buildNigeriaBoundaryVerificationReport(input);
  assert.equal(report.counts.sourceFctAreaCouncils, 6);
  assert.equal(report.outcome, "IDENTITIES_AND_GEOMETRY_STRUCTURE_MATCHED");
});
