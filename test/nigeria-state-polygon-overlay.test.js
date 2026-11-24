import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaStatePolygonOverlay } from "../src/modules/geography/nigeria-state-polygon-overlay.js";

const STATES=[
  "Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno","Cross River","Delta",
  "Ebonyi","Edo","Ekiti","Enugu","Federal Capital Territory","Gombe","Imo","Jigawa","Kaduna","Kano",
  "Katsina","Kebbi","Kogi","Kwara","Lagos","Nasarawa","Niger","Ogun","Ondo","Osun","Oyo","Plateau",
  "Rivers","Sokoto","Taraba","Yobe","Zamfara",
];
const feature=(name,x0,x1,properties,id)=>({
  type:"Feature",id,properties,
  geometry:{type:"Polygon",coordinates:[[[x0,0],[x1,0],[x1,1],[x0,1],[x0,0]]]},
});
function fixtures(){
  const grid3={type:"FeatureCollection",features:[]};
  const ocha={type:"FeatureCollection",features:[]};
  const osgof={type:"FeatureCollection",features:[]};
  STATES.forEach((state,index)=>{
    const x=index*3;
    grid3.features.push(feature(state,x,x+1,{statename:state},"grid-"+state));
    ocha.features.push(feature(state,x,x+1,{adm1_name:state},"ocha-"+state));
    osgof.features.push(feature(state,x,x+0.5,{adm1nm:state,adm1cd:"ADM"+index,adm2cd:"LGA-A"},"osgof-a-"+state));
    osgof.features.push(feature(state,x+0.5,x+1,{adm1nm:state,adm1cd:"ADM"+index,adm2cd:"LGA-B"},"osgof-b-"+state));
  });
  return {grid3,ocha,osgof};
}

test("overlays all 37 States and dissolves adjacent OSGOF LGA polygons",()=>{
  const report=buildNigeriaStatePolygonOverlay(fixtures());
  assert.equal(report.reportType,"NIGERIA_THREE_SOURCE_STATE_POLYGON_OVERLAY");
  assert.equal(report.counts.states,37);
  assert.equal(report.counts.osgofLgaFeatures,74);
  const abia=report.items.find(item=>item.state==="Abia");
  for(const comparison of Object.values(abia.comparisons)){
    assert.equal(comparison.intersectionOverUnion,1);
    assert.equal(comparison.symmetricDifferenceAreaKm2,0);
    assert.equal(comparison.leftAreaCoveredByRight,1);
    assert.equal(comparison.rightAreaCoveredByLeft,1);
  }
  assert.equal(report.method.analysisCrs,"EPSG:6933");
  assert.equal(report.safety.databaseMutationPerformed,false);
  assert.equal(report.safety.stateDecisionsChanged,false);
  assert.equal(report.safety.lgaDecisionsChanged,false);
});

test("reports directional omission and commission areas for displaced State polygons",()=>{
  const input=fixtures();
  input.grid3.features[0]=feature("Abia",0.1,1.1,{statename:"Abia"},"grid-abia-shifted");
  const report=buildNigeriaStatePolygonOverlay(input);
  const comparison=report.items.find(item=>item.state==="Abia").comparisons.grid3VsOCHA;
  assert.ok(comparison.symmetricDifferenceAreaKm2>0);
  assert.ok(comparison.leftOnlyAreaKm2>0);
  assert.ok(comparison.rightOnlyAreaKm2>0);
  assert.ok(comparison.intersectionOverUnion<1);
  assert.ok(comparison.leftAreaCoveredByRight<1);
  assert.ok(comparison.rightAreaCoveredByLeft<1);
});

test("rejects incomplete, duplicate and conflicting State source inventories",()=>{
  const input=fixtures();
  assert.throws(()=>buildNigeriaStatePolygonOverlay({...input,grid3:{...input.grid3,features:input.grid3.features.slice(1)}}),/exact canonical 37-State inventory/);
  const duplicate={...input,grid3:{...input.grid3,features:[...input.grid3.features,input.grid3.features[0]]}};
  assert.throws(()=>buildNigeriaStatePolygonOverlay(duplicate),/duplicate State identity/);
  const conflicting={...input,osgof:{...input.osgof,features:[...input.osgof.features,{...input.osgof.features[0],properties:{...input.osgof.features[0].properties,adm1cd:"CONFLICT"}}]}};
  assert.throws(()=>buildNigeriaStatePolygonOverlay(conflicting),/conflicting ADM1 codes/);
});

test("rejects unclosed source rings rather than silently repairing them",()=>{
  const input=fixtures();
  input.grid3.features[0].geometry.coordinates[0].pop();
  assert.throws(()=>buildNigeriaStatePolygonOverlay(input),/unclosed linear ring/);
});
