import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildNigeriaCrosswalkEvidenceRegister, validateNigeriaCrosswalkEvidenceRegister } from "../src/modules/geography/nigeria-crosswalk-evidence-register.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(\`--\${name}=\`))?.slice(name.length + 3);
const inputPath = resolve(root, option("input") ?? "data/reference/nigeria/grid3-crosswalk-candidate-draft.json");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/grid3-crosswalk-evidence-register.json");
const validationPath = resolve(root, option("validation") ?? "data/reference/nigeria/grid3-crosswalk-evidence-register-validation.json");

async function main() {
  const draft = JSON.parse(await readFile(inputPath, "utf8"));
  const register = buildNigeriaCrosswalkEvidenceRegister(draft);
  const validation = validateNigeriaCrosswalkEvidenceRegister(register);
  await writeFile(outputPath, \`\${JSON.stringify(register, null, 2)}\n\`, "utf8");
  await writeFile(validationPath, \`\${JSON.stringify(validation, null, 2)}\n\`, "utf8");
  console.log(JSON.stringify({ outputPath, validationPath, outcome: register.outcome, counts: register.counts, validation: validation.outcome }, null, 2));
  if (register.outcome !== "EVIDENCE_REGISTER_READY_FOR_HUMAN_RESEARCH" || validation.findings.length) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
