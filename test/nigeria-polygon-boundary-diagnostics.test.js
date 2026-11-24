import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaPolygonBoundaryDiagnostics } from "../src/modules/geography/nigeria-polygon-boundary-diagnostics.js";

const square = (x0, y0, x1, y1) => ({
  type: "Feature", properties: {},
  geometry: { type: "Polygon", coordinates: [[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]]] },
});
function fixtures() {
  const names = ["Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno","Cross River","Delta","Ebonyi","Edo","Ekiti","Enugu","Federal Capital Territory","Gombe","Imo","Jigawa","Kaduna","Kano","Katsina","Kebbi","Kogi","Kwara","Lagos","Nasarawa","Niger","Ogun","Ondo","Osun","Oyo","Plateau","Rivers","Sokoto","Taraba","Yobe","Zamfara"];
  const features = names.map((name, i) => square(i * 2, 0, i * 2 + 1, 1));
  const grid3 = { type:"FeatureCollection", features: features.map((f,i)=>({...f,properties:{statename:names[i],statecode:"S"+i}})) };
  const ocha = { type:"FeatureCollection", features: features.map((f,i)=>({...f,properties:{adm1_en:names[i],adm1_pcode:"NG"+i}})) };
  const osgof = { type:"FeatureCollection", features: features.map((f,i)=>({...f,properties:{adm1nm:names[i],adm1cd:"NGA"+i,adm2nm:"LGA "+i,adm2cd:"NGA"+i+"001"}})) };
  return {grid3,ocha,osgof};
}
test("compares 37 State outlines across GRID3, OCHA and OSGOF ADM1 groups", () => {
  const report = buildNigeriaPolygonBoundaryDiagnostics(fixtures());
  assert.equal(report.counts.states,37);
  assert.equal(report.counts.osgofLgaFeatures,37);
  assert.equal(report.items[0].comparisons.grid3VsOcha.symmetricSampledHausdorffMeters,0);
  assert.equal(report.safety.stateDecisionsChanged,false);
});
test("supports OCHA COD-AB v01 adm1_name State identity", () => {
  const input = fixtures();
  for (const feature of input.ocha.features) {
    feature.properties.adm1_name = feature.properties.adm1_en;
    delete feature.properties.adm1_en;
  }
  const report = buildNigeriaPolygonBoundaryDiagnostics(input);
  assert.equal(report.counts.states, 37);
  assert.equal(report.items[0].state, "Abia");
  assert.equal(report.items[0].sourceIdentity.ocha.name, "Abia");
});
test("normalizes the two verified OSGOF State-label variants without rewriting source labels", () => {
  const input = fixtures();
  const akwa = input.osgof.features.find(feature => feature.properties.adm1nm === "Akwa Ibom");
  const nasarawa = input.osgof.features.find(feature => feature.properties.adm1nm === "Nasarawa");
  akwa.properties.adm1nm = "Akwa lbom";
  akwa.properties.adm1cd = "NGA003";
  nasarawa.properties.adm1nm = "Nassarawa";
  nasarawa.properties.adm1cd = "NGA026";

  const report = buildNigeriaPolygonBoundaryDiagnostics(input);
  const akwaItem = report.items.find(item => item.state === "Akwa Ibom");
  const nasarawaItem = report.items.find(item => item.state === "Nasarawa");

  assert.equal(akwaItem.sourceIdentity.osgof.name, "Akwa lbom");
  assert.equal(akwaItem.sourceIdentity.osgof.code, "NGA003");
  assert.equal(akwaItem.sourceIdentity.osgof.canonicalStateIdentity, "Akwa Ibom");
  assert.equal(akwaItem.sourceIdentity.osgof.identityNormalizationRule, "OSGOF_SOURCE_LABEL_TYPO_AKWA_LBOM");
  assert.equal(nasarawaItem.sourceIdentity.osgof.name, "Nassarawa");
  assert.equal(nasarawaItem.sourceIdentity.osgof.code, "NGA026");
  assert.equal(nasarawaItem.sourceIdentity.osgof.canonicalStateIdentity, "Nasarawa");
  assert.equal(nasarawaItem.sourceIdentity.osgof.identityNormalizationRule, "OSGOF_SOURCE_LABEL_TYPO_NASSARAWA");
});

test("rejects an unrecognized OSGOF State label instead of guessing an alias", () => {
  const input = fixtures();
  input.osgof.features.find(feature => feature.properties.adm1nm === "Nasarawa").properties.adm1nm = "Nasarawa Province";
  assert.throws(() => buildNigeriaPolygonBoundaryDiagnostics(input), /same normalized 37-State set/);
});
test("rejects incomplete State inventory", () => {
  const input=fixtures(); input.osgof.features.pop();
  assert.throws(()=>buildNigeriaPolygonBoundaryDiagnostics(input),/exactly 37 States/);
});
test("rejects duplicate State identity", () => {
  const input=fixtures(); input.grid3.features[1].properties.statename="Abia";
  assert.throws(()=>buildNigeriaPolygonBoundaryDiagnostics(input),/duplicate State identity/);
});
test("rejects conflicting OSGOF ADM1 codes", () => {
  const input=fixtures();
  input.osgof.features[1].properties.adm1nm="Abia";
  input.osgof.features[1].properties.adm1cd="WRONG";
  assert.throws(()=>buildNigeriaPolygonBoundaryDiagnostics(input),/conflicting ADM1 codes/);
});
test("keeps the report diagnostic-only and all decisions unchanged", () => {
  const report=buildNigeriaPolygonBoundaryDiagnostics(fixtures());
  assert.equal(report.outcome,"DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW");
  assert.equal(report.safety.databaseMutationPerformed,false);
  assert.equal(report.safety.mappingsApproved,false);
});
