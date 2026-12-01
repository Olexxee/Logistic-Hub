import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import { analyzeCrossRepositoryContracts } from "./lib/cross-repository-contract-topology.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function argument(name, fallback) {
  return process.argv.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3) ?? fallback;
}
async function jsonFile(file) {
  return JSON.parse(await readFile(path.resolve(ROOT, file), "utf8"));
}
try {
  const api = await SwaggerParser.validate(path.resolve(ROOT, argument("openapi", "docs/openapi.yaml")));
  const operational = await jsonFile(argument("operational", "topology-artifacts/operational-frontend.json"));
  const customer = await jsonFile(argument("customer", "topology-artifacts/customer-frontend.json"));
  const http = await jsonFile(argument("http", "topology-artifacts/http-routes.json"));
  if (operational.reportType !== "LOGISTIC_HUB_FRONTEND_TOPOLOGY") throw new Error("Operational frontend topology report has an unexpected reportType.");
  if (customer.reportType !== "LOGISTIC_HUB_CUSTOMER_FRONTEND_TOPOLOGY") throw new Error("Customer frontend topology report has an unexpected reportType.");
  if (http.reportType !== "LOGISTIC_HUB_HTTP_ROUTE_TOPOLOGY") throw new Error("Backend HTTP topology report has an unexpected reportType.");
  const report = analyzeCrossRepositoryContracts({
    api, operational, customer, http,
    versions: {
      backend: process.env.BACKEND_COMMIT_SHA ?? null,
      operationalFrontend: process.env.OPERATIONAL_FRONTEND_SHA ?? null,
      customerFrontend: process.env.CUSTOMER_FRONTEND_SHA ?? null,
    },
  });
  if (argument("format", "json") === "summary") {
    process.stdout.write([
      "Frontend API call sites: " + report.counts.frontendCallSites,
      "Frontend path variants: " + report.counts.frontendPathVariants,
      "Matched documented and mounted: " + report.counts.matchedDocumentedAndMounted,
      "No OpenAPI contract: " + report.counts.noOpenApiContract,
      "Method not documented: " + report.counts.methodNotDocumented,
      "Documented but not found in mounted route graph: " + report.counts.documentedButNotMounted,
      "Documented but not implemented: " + report.counts.documentedButNotImplemented,
      "Unresolved frontend paths: " + report.counts.unresolvedFrontendPaths,
      "Backend OpenAPI operations: " + report.counts.backendOpenApiOperations,
      "Backend mounted operations: " + report.counts.backendMountedOperations,
      "Mounted backend routes missing OpenAPI: " + report.counts.mountedBackendRoutesMissingOpenApi,
      "OpenAPI operations not referenced by either frontend: " + report.counts.openApiOperationsNotReferencedByFrontends,
      "Review findings (not auto-fail): " + report.counts.reviewFindings,
      "Backend commit: " + (report.versions.backend ?? "not supplied"),
      "Operational frontend commit: " + (report.versions.operationalFrontend ?? "not supplied"),
      "Customer frontend commit: " + (report.versions.customerFrontend ?? "not supplied"),
    ].join("\n") + "\n");
  } else process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch (error) {
  console.error("Cross-repository contract topology failed:", error.message);
  process.exitCode = 1;
}
