import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCrossSystemAuthorization } from "../scripts/lib/cross-system-authorization-topology.js";

const operational = {
  reportType: "LOGISTIC_HUB_FRONTEND_TOPOLOGY",
  routeApiUsage: [{
    path: "/admin/bookings",
    guards: ["RequireAuth", "RequireRole"],
    componentNames: ["AdminBookingsPage"],
    apiCalls: [{ method: "GET", sourceFile: "src/features/admin/api/bookings.api.ts", line: 10, pathAlternatives: ["/bookings"] }],
  }],
};
const customer = {
  reportType: "LOGISTIC_HUB_CUSTOMER_FRONTEND_TOPOLOGY",
  routeApiUsage: [{
    path: "/customer/booking",
    guards: ["RequireAuth"],
    componentNames: ["BookingPage"],
    apiCalls: [{ method: "POST", sourceFile: "src/features/customer/booking.api.ts", line: 20, pathAlternatives: ["/bookings"] }],
  }],
};
const routeSecurity = {
  reportType: "LOGISTIC_HUB_ROUTE_SECURITY_TOPOLOGY",
  endpoints: [{
    method: "GET", fullPath: "/api/v1/bookings", module: "bookings", sourceFile: "src/modules/bookings/bookings.routes.js", line: 4,
    signals: { authentication: true, authorization: true }, mountGuards: [], routerMiddleware: [], routeMiddlewareAndHandlers: [], reviewCandidates: [],
  }, {
    method: "POST", fullPath: "/api/v1/bookings", module: "bookings", sourceFile: "src/modules/bookings/bookings.routes.js", line: 8,
    signals: { authentication: false, authorization: false }, mountGuards: [], routerMiddleware: [], routeMiddlewareAndHandlers: [], reviewCandidates: [],
  }],
};
const contracts = {
  reportType: "LOGISTIC_HUB_CROSS_REPOSITORY_CONTRACT_TOPOLOGY",
  versions: { backend: "b1", operationalFrontend: "o1", customerFrontend: "c1" },
  frontendCallSites: [{
    sourceFile: "src/features/admin/api/bookings.api.ts", line: 10, method: "GET", status: "MATCHED",
    matches: [{ method: "GET", frontendPath: "/bookings", status: "MATCHED_DOCUMENTED_AND_MOUNTED", securityRequired: true }],
  }, {
    sourceFile: "src/features/customer/booking.api.ts", line: 20, method: "POST", status: "MATCHED",
    matches: [{ method: "POST", frontendPath: "/bookings", status: "MATCHED_DOCUMENTED_AND_MOUNTED", securityRequired: true }],
  }],
};

test("builds a cross-system route-to-API-to-backend authorization graph", () => {
  const report = analyzeCrossSystemAuthorization({ operational, customer, routeSecurity, contracts });
  assert.equal(report.reportType, "LOGISTIC_HUB_CROSS_SYSTEM_AUTHORIZATION_TOPOLOGY");
  assert.equal(report.versions.customerFrontend, "c1");
  assert.equal(report.counts.frontendRoutes, 2);
  assert.equal(report.counts.frontendApiCallOccurrences, 2);
  assert.equal(report.counts.linkedFrontendCallsToBackendEndpoints, 2);
  assert.equal(report.counts.routesWithAuthenticationGuard, 2);
  assert.equal(report.counts.routesWithRoleGuard, 1);
  assert.ok(report.findings.some(item => item.code === "OPENAPI_PROTECTED_OPERATION_MISSING_BACKEND_AUTH_SIGNAL"));
  assert.ok(report.graph.edges.some(edge => edge.type === "route-invokes-api-call"));
  assert.ok(report.graph.edges.some(edge => edge.type === "api-call-targets-backend-endpoint"));
});

test("does not invent role grants from route guard names", () => {
  const report = analyzeCrossSystemAuthorization({ operational, customer, routeSecurity, contracts });
  assert.ok(report.semantics.some(text => text.includes("No role-to-endpoint grant is asserted")));
  assert.ok(!report.graph.edges.some(edge => edge.type === "role-granted-endpoint"));
});

test("rejects mismatched input report types", () => {
  assert.throws(() => analyzeCrossSystemAuthorization({
    operational: {}, customer, routeSecurity, contracts,
  }), /unexpected reportType/);
});
