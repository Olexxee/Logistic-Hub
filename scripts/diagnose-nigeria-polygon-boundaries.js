import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildNigeriaPolygonBoundaryDiagnostics } from "../src/modules/geography/nigeria-polygon-boundary-diagnostics.js";

const args=process.argv.slice(2);
const option=name=>args.find(v=>v.startsWith("--"+name+"="))?.slice(name.length+3);
const read=async path=>JSON.parse(await readFile(resolve(path),"utf8"));
const [grid3,ocha,osgof]=await Promise.all([
  read(option("grid3")??"data/reference/nigeria/grid3-nigeria-states.geojson"),
  read(option("ocha")??"data/reference/nigeria/ocha-cod-ab/ocha-nigeria-states.geojson"),
  read(option("osgof")??"data/reference/nigeria/osgof/osgof-reference-a67a3add567c5ee1ee7bc8411992b385c589d2c1d0294fe3487d8bb1bccecbe0.geojson"),
]);
const report=buildNigeriaPolygonBoundaryDiagnostics({grid3,ocha,osgof});
const output=resolve(option("output")??"data/reference/nigeria/nigeria-three-source-polygon-boundary-diagnostics.json");
await writeFile(output,JSON.stringify(report,null,2)+"\n","utf8");
console.log(JSON.stringify({output,outcome:report.outcome,counts:report.counts,
  initialReview:report.items.slice(0,5).map(item=>({state:item.state,
    grid3OchaP95m:item.comparisons.grid3VsOcha.sourceToTarget.p95Meters,
    grid3OsgofP95m:item.comparisons.grid3VsOsgof.sourceToTarget.p95Meters,
    ochaOsgofP95m:item.comparisons.ochaVsOsgof.sourceToTarget.p95Meters,
    osgofRepeatedEdges:item.boundaryConstruction.osgofRepeatedEdgeKeys})),safety:report.safety},null,2));
