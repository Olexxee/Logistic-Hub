import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Prisma ownership inventory reports repository candidates and non-repository access separately", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-model-ownership.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_PRISMA_MODEL_ACCESS_AND_OWNERSHIP_CANDIDATES");
  assert.ok(report.counts.models >= 100);
  assert.ok(report.counts.sourceFilesScanned > 100);
  assert.ok(report.counts.modelDelegateUsages > 0);
  assert.ok(report.ownershipCandidates.some(item => item.candidateRepositoryModules.length > 0));
  const driverProfile = report.ownershipCandidates.find(item => item.model === "DriverProfile");
  assert.ok(driverProfile.writeAccessingModules.length > 0);
  assert.ok(Array.isArray(driverProfile.nonRepositoryWriteModules));
  assert.ok(Array.isArray(driverProfile.serviceWriteModules));
  assert.ok(Array.isArray(driverProfile.routeWriteModules));
  assert.ok(report.usages.every(usage => ["REPOSITORY", "ROUTE", "CONTROLLER", "SERVICE", "WORKER", "OTHER"].includes(usage.layer)));
  assert.ok(Array.isArray(report.rawSqlFiles));
  assert.ok(Array.isArray(report.transactionFiles));
});
