import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Prisma topology inventory discovers relational models and foreign-key dependencies", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-data-topology.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_PRISMA_RELATIONAL_TOPOLOGY");
  assert.ok(report.counts.models >= 100);
  assert.ok(report.counts.foreignKeyRelations >= 150);
  assert.equal(report.counts.unresolvedRelationTargets, 0);
  assert.ok(report.modelGraph.nodes.some(node => node.id === "ParcelBooking"));
  assert.ok(report.relations.some(relation => relation.from === "User"));
});
