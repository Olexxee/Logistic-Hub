import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("runtime composition inventory discovers mounted routers and embedded workers", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-runtime-topology.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_RUNTIME_COMPOSITION");
  assert.ok(report.routeMountCount >= 40);
  assert.ok(report.routeMounts.some(route => route.basePath === "/api/v1/geography"));
  assert.ok(report.embeddedWorkers.length >= 3);
  assert.ok(report.embeddedWorkers.some(worker => worker.factory === "createOutboxWorker" && worker.startedAtStartup));
  assert.ok(report.embeddedWorkers.some(worker => worker.factory === "createIntegrationWebhookDeliveryWorker" && worker.startedAtStartup));
  assert.ok(report.embeddedWorkers.some(worker => worker.factory === "createDriverEligibilityAlertWorker" && worker.defined && !worker.startedAtStartup));
});
