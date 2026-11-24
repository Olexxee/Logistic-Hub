import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_NIGERIA_STATES,
  buildNigeriaPolygonBoundaryLocalization,
  summarizeNigeriaPolygonBoundaryLocalization,
} from "../src/modules/geography/nigeria-polygon-boundary-localization.js";

const PRIORITY=["Adamawa","Gombe","Kebbi","Sokoto","Zamfara"];
const polygon=(x0,y0,x1,y1,properties,id)=>({
  type:"Feature",id,properties,
  geometry:{type:"Polygon",coordinates:[[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]]]},
});
function fixtures(){
  const grid3={type:"FeatureCollection",features:[]};
  const ocha={type:"FeatureCollection",features:[]};
  const osgof={type:"FeatureCollection",features:[]};
  PRIORITY.forEach((state,i)=>{
    const x=i*3;
    grid3.features.push(polygon(x+0.02,0,x+1.02,1,{statename:state,statecode:"S"+i},"grid-"+state));
    ocha.features.push(polygon(x,0,x+1,1,{adm1_en:state,adm1_pcode:"NG"+i},"ocha-"+state));
    osgof.features.push(polygon(x,0,x+1,1,{adm1nm:state,adm1cd:"NGA"+i,adm2cd:"LGA-"+state},"osgof-"+state));
  });
  return {grid3,ocha,osgof};
}
test("localizes above-threshold sections using point-to-continuous-segment distances",()=>{
  const report=buildNigeriaPolygonBoundaryLocalization(fixtures());
  assert.equal(report.items.length,5);
  const adamawa=report.items.find(x=>x.state==="Adamawa");
  assert.ok(adamawa.comparisons.grid3VsOCHA.sourceToTarget.exceedanceSampleCount>0);
  assert.ok(adamawa.comparisons.grid3VsOCHA.sourceToTarget.sections.length>0);
  const section=adamawa.comparisons.grid3VsOCHA.sourceToTarget.sections[0];
  assert.ok(section.sourceProvenance.length>0);
  assert.ok(section.targetProvenance.length>0);
  assert.ok(section.sourceFeatureIds.includes(section.sourceFeatureId));
  assert.ok(section.targetFeatureIds.length>0);
  assert.equal(report.method.distanceMethod.includes("point-to-target-segment"),true);
});
test("joins above-threshold sections across directly adjacent source-ring edges",()=>{
  const input=fixtures();
  const grid3=input.grid3.features.find(f=>f.properties.statename==="Adamawa");
  grid3.geometry.coordinates=[[[0,0.02],[0.5,0.02],[1,0.02],[1,1.02],[0,1.02],[0,0.02]]];
  const report=buildNigeriaPolygonBoundaryLocalization(input);
  const sections=report.items.find(x=>x.state==="Adamawa").comparisons.grid3VsOCHA.sourceToTarget.sections;
  const joined=sections.find(section=>section.sourceProvenance.some(p=>p.segmentIndex===1)&&section.sourceProvenance.some(p=>p.segmentIndex===2));
  assert.ok(joined,"expected adjacent discrepant source edges to be grouped");
  assert.ok(joined.sourceEdgeIndexes.length>=2);
});
test("accepts OCHA COD-AB v01 adm1_name field",()=>{
  const input=fixtures();
  for(const feature of input.ocha.features){feature.properties.adm1_name=feature.properties.adm1_en;delete feature.properties.adm1_en;}
  const report=buildNigeriaPolygonBoundaryLocalization(input);
  assert.equal(report.items.length,5);
});
test("flags unmatched OSGOF edges whose midpoint lies inside another LGA polygon",()=>{
  const input=fixtures();
  const outer=input.osgof.features.find(f=>f.properties.adm1nm==="Adamawa");
  input.osgof.features.push(polygon(0.2,0.2,0.4,0.4,{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-inner"},"inner-lga"));
  const report=buildNigeriaPolygonBoundaryLocalization(input);
  const topology=report.items.find(x=>x.state==="Adamawa").osgofTopology;
  assert.ok(topology.possibleInternalEdgeCount>0);
  assert.ok(topology.possibleInternalEdges[0].containingOtherLgaFeatureIds.length>0);
  assert.equal(outer.properties.adm1nm,"Adamawa");
});

test("detects unmatched edges coincident with differently segmented neighbouring LGA boundaries",()=>{
  const input=fixtures();
  input.osgof.features=input.osgof.features.filter(f=>f.properties.adm1nm!=="Adamawa");
  input.osgof.features.push({
    type:"Feature",id:"adamawa-west",properties:{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-west"},
    geometry:{type:"Polygon",coordinates:[[[0,0],[0.5,0],[0.5,1],[0,1],[0,0]]]},
  });
  input.osgof.features.push({
    type:"Feature",id:"adjacent-lga",properties:{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-east"},
    geometry:{type:"Polygon",coordinates:[[[0.5,0],[1,0],[1,1],[0.5,1],[0.5,0.4],[0.5,0]]]},
  });
  const report=buildNigeriaPolygonBoundaryLocalization(input);
  const topology=report.items.find(x=>x.state==="Adamawa").osgofTopology;
  const coincident=topology.possibleInternalEdges.find(edge=>edge.coincidentOtherLgaBoundarySegments.some(match=>match.featureId==="adjacent-lga"));
  assert.ok(coincident,"expected a coincident unmatched boundary edge to be flagged");
  assert.equal(coincident.containingOtherLgaFeatureIds.includes("adjacent-lga"),false);
  assert.ok(coincident.coincidentOtherLgaBoundarySegments.some(match=>match.overlapMeters>0.5&&match.maximumLineOffsetMeters<=0.05));
});

test("does not classify shared endpoint-only contacts as internal edges",()=>{
  const input=fixtures();
  const endpointA={
    type:"Feature",id:"endpoint-a",properties:{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-endpoint-a"},
    geometry:{type:"Polygon",coordinates:[[[0.2,0.2],[0.5,0.2],[0.5,0.2000002],[0.2,0.2]]]},
  };
  const endpointB={
    type:"Feature",id:"endpoint-b",properties:{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-endpoint-b"},
    geometry:{type:"Polygon",coordinates:[[[0.5,0.2000002],[0.8,0.3],[0.8,0.1],[0.5,0.2000002]]]},
  };
  input.osgof.features=input.osgof.features.filter(f=>f.properties.adm1nm!=="Adamawa");
  input.osgof.features.push(endpointA,endpointB);

  // Keep the comparison datasets spatially aligned with this deliberately sparse
  // topology fixture. Otherwise the unrelated 60 km nearest-segment guard fires
  // before the endpoint-contact assertion can exercise the topology classifier.
  input.grid3.features=input.grid3.features.filter(f=>f.properties.statename!=="Adamawa");
  input.ocha.features=input.ocha.features.filter(f=>(f.properties.adm1_en??f.properties.adm1_name)!=="Adamawa");
  for (const [source,properties] of [
    [input.grid3,{statename:"Adamawa",statecode:"S0"}],
    [input.ocha,{adm1_en:"Adamawa",adm1_pcode:"NG0"}],
  ]) {
    for (const [feature,index] of [[endpointA,1],[endpointB,2]]) {
      source.features.push({
        type:"Feature",id:source===input.grid3?"grid-endpoint-"+index:"ocha-endpoint-"+index,
        properties:{...properties},
        geometry:structuredClone(feature.geometry),
      });
    }
  }
  const topology=buildNigeriaPolygonBoundaryLocalization(input).items.find(x=>x.state==="Adamawa").osgofTopology;
  assert.equal(topology.possibleInternalEdges.some(edge=>edge.featureIds.includes("endpoint-a")),false);
  assert.ok(topology.externalBoundaryCandidates.some(edge=>edge.featureIds.includes("endpoint-a")));
});
test("does not classify a near-parallel boundary offset by more than the collinearity tolerance",()=>{
  const input=fixtures();
  input.osgof.features=input.osgof.features.filter(f=>f.properties.adm1nm!=="Adamawa");
  input.osgof.features.push(polygon(0.2,0.1,0.5,0.9,{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-offset-a"},"offset-a"));
  input.osgof.features.push(polygon(0.5000045,0.1,0.8,0.9,{adm1nm:"Adamawa",adm1cd:"NGA0",adm2cd:"LGA-offset-b"},"offset-b"));
  const topology=buildNigeriaPolygonBoundaryLocalization(input).items.find(x=>x.state==="Adamawa").osgofTopology;
  const source=topology.possibleInternalEdges.filter(edge=>edge.featureIds.includes("offset-a"));
  assert.equal(source.some(edge=>edge.coincidentOtherLgaBoundarySegments.some(match=>match.featureId==="offset-b")),false);
});

test("rejects duplicate or unknown State selections before geometry work",()=>{
  const input=fixtures();
  assert.throws(()=>buildNigeriaPolygonBoundaryLocalization({...input,priorityStates:["Adamawa","Adamawa"]}),/duplicate State identities/);
  assert.throws(()=>buildNigeriaPolygonBoundaryLocalization({...input,priorityStates:["Atlantis"]}),/unrecognized Nigeria State/);
  assert.throws(()=>buildNigeriaPolygonBoundaryLocalization({...input,priorityStates:[]}),/at least one recognized State/);
});

test("creates a compact all-State summary without dropping review counts or safety flags",()=>{
  const full=buildNigeriaPolygonBoundaryLocalization(fixtures());
  const summary=summarizeNigeriaPolygonBoundaryLocalization(full);
  assert.equal(summary.reportType,"NIGERIA_STATE_BOUNDARY_LOCALIZATION_SUMMARY");
  assert.equal(summary.completeInventory,false);
  assert.equal(summary.processedStates.length,5);
  assert.equal(summary.schemaVersion,1);
  assert.equal(summary.detailLevel,"COMPACT_SUMMARY");
  assert.equal(ALL_NIGERIA_STATES.length,37);
  assert.equal(summary.stateInventory.length,37);
  assert.equal(new Set(summary.stateInventory).size,37);
  assert.equal(summary.counts.states,5);
  const fullItem=full.items[0];
  const compactItem=summary.items[0];
  assert.equal(
    compactItem.comparisons.grid3VsOCHA.sourceToTarget.sectionCount,
    fullItem.comparisons.grid3VsOCHA.sourceToTarget.sections.length,
  );
  assert.equal("sections" in compactItem.comparisons.grid3VsOCHA.sourceToTarget,false);
  assert.equal("externalBoundaryCandidates" in compactItem.osgofTopology,false);
  assert.equal(compactItem.osgofTopology.possibleInternalEdges.length,fullItem.osgofTopology.possibleInternalEdges.length);
  assert.equal(summary.safety.databaseMutationPerformed,false);
  assert.equal(summary.safety.stateDecisionsChanged,false);
  assert.equal(summary.safety.lgaDecisionsChanged,false);
  assert.equal(summary.safety.mappingsApproved,false);
});
test("rejects summarization of an unrelated or malformed report",()=>{
  assert.throws(()=>summarizeNigeriaPolygonBoundaryLocalization({reportType:"OTHER",items:[]}),/valid Nigeria polygon-boundary localization report/);
});

test("keeps localization diagnostic-only and preserves source-independence caveats",()=>{
  const report=buildNigeriaPolygonBoundaryLocalization(fixtures());
  assert.equal(report.schemaVersion,2);
  assert.equal(report.outcome,"DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW");
  assert.equal(report.sourceIndependence.OSGOF,"Not established; source lineage remains pending documentary verification.");
  assert.equal(report.safety.stateDecisionsChanged,false);
  assert.equal(report.safety.lgaDecisionsChanged,false);
  assert.equal(report.safety.mappingsApproved,false);
  assert.equal(report.safety.databaseMutationPerformed,false);
});
