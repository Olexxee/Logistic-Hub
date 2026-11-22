import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { auditNigeriaCrosswalkCandidateDraft } from "../src/modules/geography/nigeria-crosswalk-candidate-audit.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const inputPath = resolve(root, option("input") ?? "data/reference/nigeria/grid3-crosswalk-candidate-draft.json");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/grid3-crosswalk-candidate-audit.json");
const textPath = resolve(root, option("text") ?? "data/reference/nigeria/grid3-crosswalk-candidate-audit.txt");

async function main() {
  const report = JSON.parse(await readFile(inputPath, "utf8"));
  const audit = auditNigeriaCrosswalkCandidateDraft(report);
  await writeFile(outputPath, `${JSON.stringify(audit, null, 2)}\n`, "utf8");

  const lines = [
    "GRID3 CROSSWALK CANDIDATE STRUCTURAL AUDIT",
    "",
    `Outcome: ${audit.outcome}`,
    `Identity verified: ${audit.identityVerified}`,
    `Approval granted: ${audit.approvalGranted}`,
    "",
    "COUNTS",
    JSON.stringify(audit.counts, null, 2),
    "",
    "FINDINGS",
    JSON.stringify(audit.findings, null, 2),
    "",
    "LIMITATIONS",
    ...audit.limitations.map((item, index) => `${index + 1}. ${item}`),
  ];
  await writeFile(textPath, `${lines.join("\n")}\n`, "utf8");

  console.log(JSON.stringify({
    jsonOutputPath: outputPath,
    textOutputPath: textPath,
    outcome: audit.outcome,
    counts: audit.counts,
  }, null, 2));

  if (audit.findings.length) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
