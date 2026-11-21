import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { buildNigeriaBoundaryCrosswalkReport } from "../src/modules/geography/nigeria-boundary-crosswalk.js";

const directory = resolve(process.cwd(), "data/reference/nigeria");
const args = process.argv.slice(2);
const value = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const crosswalkPath = resolve(process.cwd(), value("crosswalk") ?? "data/reference/nigeria/grid3-canonical-crosswalk.json");
const outputPath = value("output") ? resolve(process.cwd(), value("output")) : null;
const readJson = async path => JSON.parse(await readFile(path, "utf8"));

async function main() {
  const [states, lgas, manifest, crosswalk] = await Promise.all([
    readJson(resolve(directory, "grid3-nigeria-states.geojson")),
    readJson(resolve(directory, "grid3-nigeria-lgas.geojson")),
    readJson(resolve(directory, "manifest.json")),
    readJson(crosswalkPath),
  ]);
  const report = buildNigeriaBoundaryCrosswalkReport({
    states, lgas, manifest, crosswalk,
    canonicalGeography: nigeriaGeography,
    canonicalSource: NIGERIA_GEOGRAPHY_SOURCE,
  });
  const serialized = JSON.stringify(report, null, 2);
  if (outputPath) await writeFile(outputPath, `${serialized}\n`, "utf8");
  console.log(serialized);
  if (report.outcome !== "READY_FOR_HUMAN_REVIEW") process.exitCode = 1;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
