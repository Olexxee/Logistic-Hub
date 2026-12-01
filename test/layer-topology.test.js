import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("layer topology classifies application imports and reports boundary candidates", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-layer-topology.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_LAYER_DEPENDENCY_TOPOLOGY");
  assert.ok(report.counts.sourceFiles > 100);
  assert.ok(report.counts.localImportEdges > 100);
  assert.equal(report.counts.unresolvedRelativeImports, 0);
  assert.ok(report.layerDependencyCounts.some(item => item.pair === "SERVICE -> ROUTE"));
  assert.ok(Array.isArray(report.candidateViolations));
});
