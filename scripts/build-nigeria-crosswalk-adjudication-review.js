import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  buildNigeriaCrosswalkAdjudicationReview,
  renderNigeriaCrosswalkAdjudicationReviewMarkdown,
} from "../src/modules/geography/nigeria-crosswalk-adjudication-review.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const stateCode = option("state-code");
const suffix = stateCode === "NG-OS" ? "osun-" : "";
const inputPath = resolve(root, option("input") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register.json");
const outputPath = resolve(root, option("output") ?? `data/reference/nigeria/${suffix}nigeria-crosswalk-adjudication-review.json`);
const markdownPath = resolve(root, option("markdown") ?? `data/reference/nigeria/${suffix}nigeria-crosswalk-adjudication-review.md`);

async function main() {
  let register;
  try {
    register = JSON.parse(await readFile(inputPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`Adjudication register not found: ${inputPath}`);
    throw new Error(`Adjudication register is not valid JSON: ${error.message}`);
  }

  const report = buildNigeriaCrosswalkAdjudicationReview(register, { ...(stateCode ? { stateCode } : {}) });
  const markdown = renderNigeriaCrosswalkAdjudicationReviewMarkdown(report);
  await Promise.all([
    writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8"),
    writeFile(markdownPath, markdown, "utf8"),
  ]);

  console.log(JSON.stringify({
    outputPath,
    markdownPath,
    outcome: report.outcome,
    scope: report.scope,
    counts: report.counts,
    reviewOrder: report.reviewOrder.map(({ key, count, priority }) => ({ key, count, priority })),
    validation: report.sourceRegister.validationOutcome,
    safety: report.safety,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
