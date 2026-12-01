import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("application topology analyzer discovers source files and local dependencies", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-application-topology.js", "--format=json"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_APPLICATION_TOPOLOGY");
  assert.ok(report.counts.sourceFiles > 100);
  assert.ok(report.counts.fileDependencies > 100);
  assert.equal(report.counts.unresolvedRelativeImports, 0);
  assert.equal(report.fileGraph.acyclic, true);
  assert.ok(report.architectureGraph.nodes.some(node => node.id === "application"));
  assert.ok(report.entrypoints.includes("src/server.js"));
  assert.ok(Array.isArray(report.fileGraph.cycles));
  assert.ok(Array.isArray(report.unresolvedImports));
});
