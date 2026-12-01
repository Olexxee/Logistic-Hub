import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCrossRepositoryContracts, normalizeApiPath } from "../scripts/lib/cross-repository-contract-topology.js";
const api = { paths: {
  "/parcel-bookings": { post: { operationId: "createParcelBooking", "x-implementation-status": "implemented", security: [{ bearerAuth: [] }], parameters: [{ name: "Idempotency-Key", in: "header", required: true }] } },
  "/parcel-bookings/{bookingId}/quotes": { post: { operationId: "createParcelQuote", "x-implementation-status": "implemented", security: [{ bearerAuth: [] }] } },
  "/health": { get: { operationId: "getHealth", "x-implementation-status": "implemented", security: [] } },
  "/planned": { get: { operationId: "plannedEndpoint", "x-implementation-status": "planned", security: [] } },
  "/vehicles": { post: { operationId: "createVehicle", "x-implementation-status": "implemented", security: [{ bearerAuth: [] }] } },
  "/vehicles/{vehicleId}": { patch: { operationId: "updateVehicle", "x-implementation-status": "implemented", security: [{ bearerAuth: [] }] } },
} };
const operational = { reportType: "LOGISTIC_HUB_FRONTEND_TOPOLOGY", apiCalls: [
  { client: "apiRequest", method: "POST", pathAlternatives: ["/parcel-bookings"], sourceFile: "src/features/admin/api/bookings.api.ts", line: 12, idempotencyKeySignal: true },
  { client: "apiRequest", method: "GET", pathAlternatives: ["/health"], sourceFile: "src/shared/api/health.api.ts", line: 4 },
  {
    client: "apiRequest", method: null, methodAlternatives: ["POST", "PATCH"],
    pathAlternatives: ["/vehicles", "/vehicles/${encodeURIComponent(vehicleId)}"],
    methodPathAlternatives: [
      { method: "POST", path: "/vehicles" },
      { method: "PATCH", path: "/vehicles/${encodeURIComponent(vehicleId)}" },
    ],
    sourceFile: "src/features/drivers/vehicles.api.ts", line: 20,
  },
] };
const customer = { reportType: "LOGISTIC_HUB_CUSTOMER_FRONTEND_TOPOLOGY", apiCalls: [
  { client: "apiRequest", method: "POST", pathAlternatives: ["/parcel-bookings/\u0024{encodeURIComponent(bookingId)}/quotes"], sourceFile: "src/features/customer/deliveries/parcel-booking.api.ts", line: 8 },
  { client: "apiRequest", method: "GET", pathAlternatives: ["/not-in-contract"], sourceFile: "src/features/customer/test.api.ts", line: 2 },
  { client: "apiRequest", method: "POST", pathAlternatives: [], sourceFile: "src/features/customer/dynamic.api.ts", line: 3 },
] };
const http = { reportType: "LOGISTIC_HUB_HTTP_ROUTE_TOPOLOGY", endpoints: [
  { method: "POST", fullPath: "/api/v1/parcel-bookings", sourceFile: "src/modules/parcel-bookings/parcel-bookings.routes.js", line: 10 },
  { method: "POST", fullPath: "/api/v1/parcel-bookings/{bookingId}/quotes", sourceFile: "src/modules/parcel-bookings/parcel-bookings.routes.js", line: 20 },
  { method: "GET", fullPath: "/api/v1/health", sourceFile: "src/modules/health/health.routes.js", line: 4 },
  { method: "POST", fullPath: "/api/v1/vehicles", sourceFile: "src/modules/drivers/drivers.vehicles.routes.js", line: 40 },
  { method: "PATCH", fullPath: "/api/v1/vehicles/{vehicleId}", sourceFile: "src/modules/drivers/drivers.vehicles.routes.js", line: 47 },
  { method: "POST", fullPath: "/api/v1/undocumented", sourceFile: "src/modules/misc/misc.routes.js", line: 8 },
] };
test("normalizes template interpolation and OpenAPI path parameters by segment shape", () => {
  assert.equal(normalizeApiPath("/parcel-bookings/\u0024{encodeURIComponent(id)}/quotes"), "/parcel-bookings/{}/quotes");
  assert.equal(normalizeApiPath("/parcel-bookings/{bookingId}/quotes"), "/parcel-bookings/{}/quotes");
  assert.equal(normalizeApiPath("/parcel-bookings/:bookingId/quotes"), "/parcel-bookings/{}/quotes");
  assert.equal(normalizeApiPath("/health?verbose=true"), "/health");
});
test("reconciles frontend calls with documented and mounted backend operations", () => {
  const report = analyzeCrossRepositoryContracts({ api, operational, customer, http, versions: { backend: "backend-sha", operationalFrontend: "ops-sha", customerFrontend: "customer-sha" } });
  assert.equal(report.reportType, "LOGISTIC_HUB_CROSS_REPOSITORY_CONTRACT_TOPOLOGY");
  assert.equal(report.versions.customerFrontend, "customer-sha");
  assert.equal(report.counts.frontendCallSites, 6);
  assert.equal(report.counts.matchedDocumentedAndMounted, 5);
  assert.equal(report.counts.noOpenApiContract, 1);
  assert.equal(report.counts.unresolvedFrontendPaths, 1);
  assert.equal(report.counts.mountedBackendRoutesMissingOpenApi, 1);
  assert.equal(report.counts.openApiOperationsNotReferencedByFrontends, 1);
  assert.ok(report.findings.some(item => item.code === "UNRESOLVED_FRONTEND_PATH"));
  const dynamicVehicleCall = report.frontendCallSites.find(call => call.sourceFile === "src/features/drivers/vehicles.api.ts");
  assert.equal(dynamicVehicleCall.status, "MATCHED");
  assert.deepEqual(dynamicVehicleCall.matches.map(match => match.method).sort(), ["PATCH", "POST"]);
  assert.ok(report.findings.some(item => item.code === "MOUNTED_BACKEND_ROUTE_MISSING_OPENAPI_CONTRACT"));
  assert.ok(report.unusedOpenApiOperations.some(item => item.operationId === "plannedEndpoint"));
});
