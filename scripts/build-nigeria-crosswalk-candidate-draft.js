import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { buildNigeriaCrosswalkCandidateDraft } from "../src/modules/geography/nigeria-crosswalk-candidate-draft.js";

const root = process.cwd();
const directory = resolve(root, "data/reference/nigeria");
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const paths = {
  recovery: resolve(root, option("recovery") ?? "data/reference/nigeria/grid3-legacy-comparison-recovery.json"),
  gaps: resolve(root, option("gaps") ?? "data/reference/nigeria/grid3-lga-gap-review.json"),
  output: resolve(root, option("output") ?? "data/reference/nigeria/grid3-crosswalk-candidate-draft.json"),
};
const readJson = async path => JSON.parse(await readFile(path, "utf8"));

async function main() {
  const [legacyRecovery, gapReview] = await Promise.all([
    readJson(paths.recovery),
    readJson(paths.gaps),
  ]);
  const report = buildNigeriaCrosswalkCandidateDraft({
    legacyRecovery,
    gapReview,
    canonicalGeography: nigeriaGeography,
    canonicalSource: NIGERIA_GEOGRAPHY_SOURCE,
  });
  await writeFile(paths.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ outputPath: paths.output, outcome: report.outcome, counts: report.counts }, null, 2));
  if (report.findings.length) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
