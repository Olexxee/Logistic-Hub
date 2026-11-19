import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryCoverageReport } from "../src/modules/geography/nigeria-boundary-coverage.js";

const polygon = (ring) => ({ type: "Polygon", coordinates: [ring] });
const square = (x1, y1, x2, y2) => polygon([[x1,y1],[x2,y1],[x2,y2],[x1,y2],[x1,y1]]);
const dataset = { id:"d1", sourceKey:"GRID3", sourceVersion:"v1", sourceName:"GRID3",
  sourceUrl:"https://grid3.gov.ng/", license:"CC BY 4.0", attribution:"GRID3", retrievedAt:new Date() };
const state = { id:"s1", level:"STATE", sourceFeatureId:"S1", sourceCode:"ST-1", sourceName:"State", geometry:square(0,0,1,1) };
const lga = (id, geometry) => ({ id, level:"LGA", sourceFeatureId:id, sourceCode:id, sourceName:id,
  parentSourceCode:"ST-1", geometry });
const run = (features) => buildNigeriaBoundaryCoverageReport({ dataset, features, expected:{states:1,lgas:features.filter(f=>f.level==="LGA").length} });

test("shared LGA edge is not classified as an interior overlap", () => {
  const result = run([state, lga("A",square(0,0,0.5,1)), lga("B",square(0.5,0,1,1))]);
  assert.equal(result.counts.overlapPairs,0);
  assert.equal(result.states[0].status,"VALID");
  assert.equal(result.scope.databaseMutationPerformed,false);
  assert.equal(result.scope.coverageCertified,false);
});

test("positive-area LGA overlap is detected", () => {
  const result = run([state, lga("A",square(0,0,0.7,1)), lga("B",square(0.3,0,1,1))]);
  assert.equal(result.counts.overlapPairs,1);
  assert.equal(result.states[0].status,"INVALID");
  assert.equal(result.findings[0].code,"LGA_INTERIOR_OVERLAP");
});

test("identical LGA polygons are detected as overlap", () => {
  const geometry = square(0,0,1,1);
  const result = run([state, lga("A",geometry), lga("B",geometry)]);
  assert.equal(result.counts.overlapPairs,1);
});

test("uncovered interior samples are reported as candidates, not certified gaps", () => {
  const result = run([state, lga("A",square(0,0,0.45,1))]);
  assert.ok(result.counts.gapCandidateSamples > 0);
  assert.ok(result.states[0].sampledCoverage.gapCandidates.length > 0);
  assert.deepEqual(Object.keys(result.states[0].sampledCoverage.gapCandidates[0]), ["longitude", "latitude", "nearestLgaBoundary"]);
  assert.equal(result.states[0].sampledCoverage.gapCandidates[0].nearestLgaBoundary.sourceCode, "A");
  assert.ok(result.states[0].sampledCoverage.gapCandidates[0].nearestLgaBoundary.distanceMetersApprox > 0);
  assert.equal(result.states[0].sampledCoverage.gapCandidates.length, 100);
  assert.equal(result.states[0].sampledCoverage.gapCandidatesTruncated, true);
  assert.equal(result.scope.coverageCertified,false);
  assert.match(result.engine.gapSemantics,/gap candidates only/);
});

test("missing dataset fails closed", () => {
  const result = buildNigeriaBoundaryCoverageReport({dataset:null,features:[]});
  assert.equal(result.outcome,"FAILED");
  assert.equal(result.findings[0].code,"DATASET_NOT_FOUND");
});
