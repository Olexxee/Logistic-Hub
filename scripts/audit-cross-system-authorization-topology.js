import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeCrossSystemAuthorization } from "./lib/cross-system-authorization-topology.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function argument(name, fallback) {
  return process.argv.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3) ?? fallback;
}
async function jsonFile(file) {
  return JSON.parse(await readFile(path.resolve(ROOT, file), "utf8"));
}
try {
  const report = analyzeCrossSystemAuthorization({
    operational: await jsonFile(argument("operational", "topology-artifacts/operational-frontend.json")),
    customer: await jsonFile(argument("customer", "topology-artifacts/customer-frontend.json")),
    routeSecurity: await jsonFile(argument("route-security", "topology-artifacts/route-security.json")),
    contracts: await jsonFile(argument("contracts", "topology-artifacts/cross-repository-contracts.json")),
  });
  const format = argument("format", "json");
  if (format === "summary") {
    process.stdout.write([
      "Frontend routes: " + report.counts.frontendRoutes,
      "Frontend API call occurrences: " + report.counts.frontendApiCallOccurrences,
      "Backend endpoints: " + report.counts.backendEndpoints,
      "Linked frontend calls to backend endpoints: " + report.counts.linkedFrontendCallsToBackendEndpoints,
      "Routes with authentication guard: " + report.counts.routesWithAuthenticationGuard,
      "Routes with role guard: " + report.counts.routesWithRoleGuard,
      "Routes with permission guard: " + report.counts.routesWithPermissionGuard,
      "Backend endpoints with authentication signal: " + report.counts.backendEndpointsWithAuthenticationSignal,
      "Backend endpoints with authorization signal: " + report.counts.backendEndpointsWithAuthorizationSignal,
      "Protected operations missing backend auth signal (review): " + report.counts.protectedOperationsMissingBackendAuthSignal,
      "Protected operations used without client auth guard (review): " + report.counts.protectedOperationsUsedWithoutClientAuthGuard,
      "Review findings: " + report.counts.reviewFindings,
      "Backend commit: " + (report.versions.backend ?? "not supplied"),
      "Operational frontend commit: " + (report.versions.operationalFrontend ?? "not supplied"),
      "Customer frontend commit: " + (report.versions.customerFrontend ?? "not supplied"),
    ].join("\n") + "\n");
  } else if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    throw new Error("Unsupported output format: " + format);
  }
} catch (error) {
  console.error("Cross-system authorization topology failed:", error.message);
  process.exitCode = 1;
}
