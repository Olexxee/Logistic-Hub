import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildNigeriaStatePolygonOverlay } from "../src/modules/geography/nigeria-state-polygon-overlay.js";

const args=process.argv.slice(2);
const option=name=>args.find(value=>value.startsWith("--"+name+"="))?.slice(name.length+3);
const read=async path=>JSON.parse(await readFile(resolve(path),"utf8"));
const [grid3,ocha,osgof]=await Promise.all([
  read(option("grid3")??"data/reference/nigeria/grid3-nigeria-states.geojson"),
  read(option("ocha")??"data/reference/nigeria/ocha-cod-ab/ocha-nigeria-states.geojson"),
  read(option("osgof")??"data/reference/nigeria/osgof/osgof-reference-a67a3add567c5ee1ee7bc8411992b385c589d2c1d0294fe3487d8bb1bccecbe0.geojson"),
]);
const report=buildNigeriaStatePolygonOverlay({grid3,ocha,osgof});
const output=resolve(option("output")??"data/reference/nigeria/nigeria-all-state-polygon-overlay.json");
await writeFile(output,JSON.stringify(report,null,2)+"\n","utf8");
console.log(JSON.stringify({
  output,
  outcome:report.outcome,
  counts:report.counts,
  states:report.items.map(item=>({
    state:item.state,
    comparisons:Object.fromEntries(Object.entries(item.comparisons).map(([key,value])=>[key,{
      intersectionOverUnion:value.intersectionOverUnion,
      symmetricDifferenceAreaKm2:value.symmetricDifferenceAreaKm2,
      leftAreaCoveredByRight:value.leftAreaCoveredByRight,
      rightAreaCoveredByLeft:value.rightAreaCoveredByLeft,
    }])),
  })),
  safety:report.safety,
},null,2));
