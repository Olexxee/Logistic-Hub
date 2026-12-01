import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("HTTP route topology maps router mounts to literal endpoint registrations", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-http-topology.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_HTTP_ROUTE_TOPOLOGY");
  assert.ok(report.counts.routeFiles > 20);
  assert.ok(report.counts.routerMounts >= 40);
  assert.ok(report.counts.endpointRegistrations > 50);
  assert.equal(report.counts.mountedRoutersWithoutSource, 0);
  assert.ok(report.counts.nestedRouterMounts >= 5);
  assert.equal(report.counts.routeFilesNotMounted, 1);
  assert.deepEqual(report.routeFilesNotMounted, ["src/modules/payments/financial.routes.js"]);
  assert.equal(report.unresolvedNestedMounts.length, 0);
  assert.equal(report.mountCycles.length, 0);
  assert.ok(report.endpoints.some(endpoint => endpoint.sourceFile === "src/modules/drivers/drivers.admin.routes.js" && endpoint.fullPath === "/api/v1/drivers/admin/drivers"));
  assert.ok(report.endpoints.some(endpoint => endpoint.sourceFile === "src/modules/partner-pricing/partner-pricing.admin.routes.js" && endpoint.fullPath === "/api/v1/admin/transport-partners"));
  const nestedSettlement = report.endpoints.find(endpoint => endpoint.sourceFile === "src/modules/partner-pricing/manual-operational-settlements.admin.routes.js");
  assert.ok(nestedSettlement);
  assert.ok(nestedSettlement.mountGuards.some(value => value.includes("authMiddleware")));
  assert.ok(nestedSettlement.mountGuards.some(value => value.includes("adminMiddleware")));
  assert.ok(report.endpoints.some(endpoint => endpoint.method === "GET" && endpoint.fullPath === "/api/v1/admin/platform-route-pricing/rates"));
  assert.ok(report.endpoints.some(endpoint => endpoint.method === "GET" && endpoint.fullPath === "/api/v1/cancellations/mine"));
  assert.ok(report.endpoints.some(endpoint => endpoint.fullPath.startsWith("/api/v1/")));
});
