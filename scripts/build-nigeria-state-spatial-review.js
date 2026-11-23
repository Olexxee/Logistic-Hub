import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  buildNigeriaStateSpatialReviewDossier,
  renderNigeriaStateSpatialReviewDossierMarkdown,
} from "../src/modules/geography/nigeria-state-spatial-review.js";

const root = process.cwd();
const args = process.argv.slice(2);
const option = name => args.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3);
const registerPath = resolve(root, option("register") ?? "data/reference/nigeria/nigeria-crosswalk-adjudication-register-state-evidence.json");
const auditPath = resolve(root, option("audit") ?? "data/reference/nigeria/spatial-audit.json");
const outputPath = resolve(root, option("output") ?? "data/reference/nigeria/nigeria-state-spatial-review-dossier.json");
const markdownPath = resolve(root, option("markdown") ?? "data/reference/nigeria/nigeria-state-spatial-review-dossier.md");

async function readJson(path, label) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(label + " not found: " + path);
    throw new Error(label + " is not valid JSON: " + error.message);
  }
}

async function main() {
  const [register, audit, auditBytes] = await Promise.all([
    readJson(registerPath, "State evidence-enriched adjudication register"),
    readJson(auditPath, "GRID3/OCHA spatial audit"),
    readFile(auditPath),
  ]);
  const auditSha256 = createHash("sha256").update(auditBytes).digest("hex");
  const report = buildNigeriaStateSpatialReviewDossier(register, audit, { auditSha256 });
  const markdown = renderNigeriaStateSpatialReviewDossierMarkdown(report);
  await Promise.all([
    writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8"),
    writeFile(markdownPath, markdown, "utf8"),
  ]);
  console.log(JSON.stringify({
    outputPath, markdownPath, outcome: report.outcome, counts: report.counts,
    initialReviewBatch: report.items.slice(0, 5).map(item => ({
      state: item.state, iou: item.spatial.iou,
      symmetricDifferenceKm2: item.spatial.symmetricDifferenceKm2,
      grid3FeatureId: item.source.grid3.featureId, ochaFeatureId: item.source.ocha.featureId,
    })),
    auditSha256, safety: report.safety,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
