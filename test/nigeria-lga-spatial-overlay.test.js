import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaLgaSpatialOverlay } from "../src/modules/geography/nigeria-lga-spatial-overlay.js";

const states = Array.from({length:37},(_,i)=>"State "+i);
function feature(side,stateIndex,lgaIndex,name,x0,x1) {
  const state=states[stateIndex];
  return {type:"Feature",id:side+"-"+stateIndex+"-"+lgaIndex,
    properties:side==="GRID3"
      ? {uniq_id:"g"+stateIndex+"-"+lgaIndex,lgacode:"G"+stateIndex+"-"+lgaIndex,lganame:name,statename:state,statecode:"S"+stateIndex}
      : {fid:"o"+stateIndex+"-"+lgaIndex,adm2_pcode:"O"+stateIndex+"-"+lgaIndex,adm2_name:name,adm1_name:state,adm1_pcode:"S"+stateIndex},
    geometry:{type:"Polygon",coordinates:[[[x0,0],[x1,0],[x1,1],[x0,1],[x0,0]]]}};
}
function fixtures() {
  const grid3=[],ocha=[];
  for(let s=0;s<37;s++) for(let l=0;l<Math.ceil(774/37);l++) {
    const i=s*21+l;if(i>=774) break;
    const x=s*4+l*1.1;
    grid3.push(feature("GRID3",s,l,"LGA "+i,x,x+1));
    ocha.push(feature("OCHA",s,l,"LGA "+i,x,x+1));
  }
  return {grid3:{type:"FeatureCollection",features:grid3},ocha:{type:"FeatureCollection",features:ocha}};
}
test("overlays 774 LGA features and reports exact-name matches as pending diagnostics",()=>{
  const report=buildNigeriaLgaSpatialOverlay(fixtures());
  assert.equal(report.reportType,"NIGERIA_GRID3_OCHA_LGA_POLYGON_OVERLAY_AUDIT");
  assert.equal(report.counts.grid3Lgas,774);
  assert.equal(report.counts.ochaLgas,774);
  assert.equal(report.counts.exactNormalizedParentAndNamePairs,774);
  assert.equal(report.highestOverlapCandidateRows.length,774);
  assert.equal(report.highestOverlapCandidateRowsOcha.length,774);
  assert.equal(report.positiveAreaCandidateRows.length,774);
  assert.equal(report.positiveAreaCandidateRows[0].grid3_lgacode,"G0-0");
  assert.equal(report.highestOverlapCandidateRows[0].iou,1);
  assert.equal(report.safety.databaseMutationPerformed,false);
});
test("retains reciprocal different-name overlap as a lead, never an identity decision",()=>{
  const input=fixtures();
  input.grid3.features[0].properties.lganame="Renamed A";
  input.ocha.features[0].properties.adm2_name="Renamed B";
  const report=buildNigeriaLgaSpatialOverlay(input);
  assert.equal(report.reciprocalDifferentNamePairs.length,1);
  assert.match(report.reciprocalDifferentNamePairs[0].interpretation,/not an identity assertion/);
});
test("OCHA reverse ranking breaks equal-IoU ties by GRID3 LGA code",()=>{
  const input=fixtures();
  input.grid3.features[1].geometry=structuredClone(input.grid3.features[0].geometry);
  [input.grid3.features[0],input.grid3.features[1]]=[input.grid3.features[1],input.grid3.features[0]];
  const report=buildNigeriaLgaSpatialOverlay(input);
  const candidate=report.highestOverlapCandidateRowsOcha.find(row=>row.ocha_pcode==="O0-0");
  assert.equal(candidate.grid3_lgacode,"G0-0");
});
test("rejects unclosed rings and wrong feature counts",()=>{
  const input=fixtures();
  input.grid3.features[0].geometry.coordinates[0].pop();
  assert.throws(()=>buildNigeriaLgaSpatialOverlay(input),/unclosed ring/);
  assert.throws(()=>buildNigeriaLgaSpatialOverlay({...input,grid3:{...input.grid3,features:[]}}),/exactly 774/);
});
