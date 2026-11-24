import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  ALL_NIGERIA_STATES,
  PRIORITY_NIGERIA_STATES,
  buildNigeriaPolygonBoundaryLocalization,
  summarizeNigeriaPolygonBoundaryLocalization,
} from "../src/modules/geography/nigeria-polygon-boundary-localization.js";

const args=process.argv.slice(2);
const option=name=>args.find(v=>v.startsWith("--"+name+"="))?.slice(name.length+3);
const read=async path=>JSON.parse(await readFile(resolve(path),"utf8"));
const [grid3,ocha,osgof]=await Promise.all([
  read(option("grid3")??"data/reference/nigeria/grid3-nigeria-states.geojson"),
  read(option("ocha")??"data/reference/nigeria/ocha-cod-ab/ocha-nigeria-states.geojson"),
  read(option("osgof")??"data/reference/nigeria/osgof/osgof-reference-a67a3add567c5ee1ee7bc8411992b385c589d2c1d0294fe3487d8bb1bccecbe0.geojson"),
]);
const stateOption=option("states");
const selectedStates=stateOption==="all"?ALL_NIGERIA_STATES:
  stateOption?stateOption.split(",").map(value=>value.trim()).filter(Boolean):PRIORITY_NIGERIA_STATES;
if(!selectedStates.length)throw new Error("--states must name at least one State or use --states=all.");
const fullReport=buildNigeriaPolygonBoundaryLocalization({
  grid3,ocha,osgof,priorityStates:selectedStates,
  thresholdMeters:Number(option("threshold")??1000),
});
const summaryOnly=args.includes("--summary-only");
const report=summaryOnly?summarizeNigeriaPolygonBoundaryLocalization(fullReport):fullReport;
const outputScope=stateOption==="all"?"all-state":stateOption?"selected-state":"priority-state";
const defaultOutput=summaryOnly
  ?`data/reference/nigeria/nigeria-${outputScope}-boundary-localization-summary.json`
  :`data/reference/nigeria/nigeria-${outputScope}-boundary-localization.json`;
const output=resolve(option("output")??defaultOutput);
await writeFile(output,JSON.stringify(report,null,2)+"\n","utf8");
console.log(JSON.stringify({
  output,outcome:report.outcome,counts:report.counts,summaryOnly,
  states:report.items.map(item=>({
    state:item.state,
    possibleOsgofInternalEdges:item.osgofTopology.possibleInternalEdgeCount,
    externalBoundaryCandidates:item.osgofTopology.externalBoundaryCandidateCount,
    comparisons:Object.fromEntries(Object.entries(item.comparisons).map(([key,value])=>[key,{
      sourceSections:value.sourceToTarget.sectionCount??value.sourceToTarget.sections?.length??0,
      targetSections:value.targetToSource.sectionCount??value.targetToSource.sections?.length??0,
      sourceMaxDeviationMeters:value.sourceToTarget.maximumDeviationMeters,
      targetMaxDeviationMeters:value.targetToSource.maximumDeviationMeters,
    }])),
  })),
  safety:report.safety,
},null,2));
