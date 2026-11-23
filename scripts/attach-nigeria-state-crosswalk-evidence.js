import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  attachNigeriaStateCrosswalkEvidence,
} from "../src/modules/geography/nigeria-state-crosswalk-evidence.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const inputPath = resolve(root, option("input") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register.json");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register-state-evidence.json");
const validationPath = resolve(root, option("validation") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register-state-evidence-validation.json");

async function main() {
  let register;
  try {
    register = JSON.parse(await readFile(inputPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`Adjudication register not found: ${inputPath}`);
    throw new Error(`Adjudication register is not valid JSON: ${error.message}`);
  }

  const { register: enriched, report } = attachNigeriaStateCrosswalkEvidence(register, {
    expectedInventory: {
      GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES: 811,
      OCHA_NGA_COD_AB_V01: 811,
    },
  });

  await Promise.all([
    writeFile(outputPath, `${JSON.stringify(enriched, null, 2)}\n`, "utf8"),
    writeFile(validationPath, `${JSON.stringify(report, null, 2)}\n`, "utf8"),
  ]);

  console.log(JSON.stringify({
    outputPath,
    validationPath,
    outcome: report.outcome,
    counts: report.counts,
    validation: report.validation.outcome,
    safety: report.safety,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
