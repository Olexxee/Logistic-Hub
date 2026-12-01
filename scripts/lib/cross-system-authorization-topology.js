const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);

function normalizePath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim()
    .replace(/^\/api\/v1(?=\/|$)/, "")
    .replace(/\$\{[^}]*\}/g, "{}")
    .replace(/:([A-Za-z0-9_]+)/g, "{}")
    .replace(/\{[^{}]*\}/g, "{}")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "") || "/";
}

function callKey(call) {
  return [call.sourceFile, call.line, String(call.method ?? "GET").toUpperCase()].join(":");
}

function routeGuardProfile(guards = []) {
  const names = new Set(guards);
  return {
    authenticationGuardPresent: ["RequireAuth", "AuthGuard"].some(name => names.has(name)),
    roleGuardPresent: ["RequireRole", "RoleGuard"].some(name => names.has(name)),
    permissionGuardPresent: names.has("RequirePermission"),
    guardNames: [...names].sort(),
  };
}

function endpointKey(method, path) {
  return String(method ?? "").toUpperCase() + " " + normalizePath(path);
}

function validateInput({ operational, customer, routeSecurity, contracts }) {
  if (operational?.reportType !== "LOGISTIC_HUB_FRONTEND_TOPOLOGY") throw new Error("Operational frontend topology report has an unexpected reportType.");
  if (customer?.reportType !== "LOGISTIC_HUB_CUSTOMER_FRONTEND_TOPOLOGY") throw new Error("Customer frontend topology report has an unexpected reportType.");
  if (routeSecurity?.reportType !== "LOGISTIC_HUB_ROUTE_SECURITY_TOPOLOGY") throw new Error("Backend route-security report has an unexpected reportType.");
  if (contracts?.reportType !== "LOGISTIC_HUB_CROSS_REPOSITORY_CONTRACT_TOPOLOGY") throw new Error("Cross-repository contract report has an unexpected reportType.");
}

export function analyzeCrossSystemAuthorization({ operational, customer, routeSecurity, contracts, versions = {} }) {
  validateInput({ operational, customer, routeSecurity, contracts });

  const routeNodes = [];
  const apiCallNodes = [];
  const backendEndpointNodes = [];
  const edges = [];
  const findings = [];
  const backendEndpoints = new Map();

  for (const endpoint of routeSecurity.endpoints ?? []) {
    const key = endpointKey(endpoint.method, endpoint.fullPath);
    const nodeId = "backend:" + key;
    backendEndpoints.set(key, { ...endpoint, nodeId });
    backendEndpointNodes.push({
      id: nodeId,
      type: "backend-endpoint",
      method: endpoint.method,
      path: endpoint.fullPath,
      module: endpoint.module,
      sourceFile: endpoint.sourceFile,
      line: endpoint.line,
      signals: endpoint.signals ?? {},
      mountGuards: endpoint.mountGuards ?? [],
      routerMiddleware: endpoint.routerMiddleware ?? [],
      routeMiddlewareAndHandlers: endpoint.routeMiddlewareAndHandlers ?? [],
      reviewCandidates: endpoint.reviewCandidates ?? [],
    });
  }

  const contractCalls = new Map((contracts.frontendCallSites ?? []).map(call => [callKey(call), call]));
  const frontendReports = [
    { report: operational, repository: "logistic-frontend" },
    { report: customer, repository: "logistichub" },
  ];

  for (const { report, repository } of frontendReports) {
    for (const route of report.routeApiUsage ?? []) {
      const routeId = repository + ":route:" + route.path;
      const guards = routeGuardProfile(route.guards);
      const routeNode = {
        id: routeId,
        type: "frontend-route",
        repository,
        path: route.path,
        routeFile: route.routeFile ?? null,
        line: route.line ?? null,
        guards,
        componentNames: route.componentNames ?? [],
      };
      routeNodes.push(routeNode);

      for (const call of route.apiCalls ?? []) {
        const key = callKey(call);
        const contractCall = contractCalls.get(key);
        const callId = repository + ":api-call:" + key;
        const callNode = {
          id: callId,
          type: "frontend-api-call",
          repository,
          method: String(call.method ?? "GET").toUpperCase(),
          sourceFile: call.sourceFile,
          line: call.line,
          pathAlternatives: call.pathAlternatives ?? (call.path ? [call.path] : []),
          contractStatus: contractCall?.status ?? "NOT_PRESENT_IN_CONTRACT_REPORT",
          guards,
        };
        apiCallNodes.push(callNode);
        edges.push({ from: routeId, to: callId, type: "route-invokes-api-call" });

        const matchedEndpoints = [];
        for (const match of contractCall?.matches ?? []) {
          const key = endpointKey(match.method, match.frontendPath);
          const endpoint = backendEndpoints.get(key);
          if (!endpoint) continue;
          matchedEndpoints.push({ match, endpoint });
        }

        if (!contractCall) {
          findings.push({
            code: "ROUTE_API_CALL_NOT_LINKED_TO_CONTRACT_INVENTORY",
            severity: "REVIEW",
            repository,
            route: route.path,
            sourceFile: call.sourceFile,
            line: call.line,
          });
          continue;
        }

        if (contractCall.status === "UNRESOLVED_PATH") {
          findings.push({
            code: "ROUTE_API_CALL_HAS_UNRESOLVED_PATH",
            severity: "REVIEW",
            repository,
            route: route.path,
            sourceFile: call.sourceFile,
            line: call.line,
          });
        }

        for (const { match, endpoint } of matchedEndpoints) {
          edges.push({ from: callId, to: endpoint.nodeId, type: "api-call-targets-backend-endpoint" });
          const securityRequired = match.securityRequired === true;
          const backendAuthSignal = endpoint.signals?.authentication === true;
          const frontendAuthGuard = guards.authenticationGuardPresent;

          if (securityRequired && !backendAuthSignal) {
            findings.push({
              code: "OPENAPI_PROTECTED_OPERATION_MISSING_BACKEND_AUTH_SIGNAL",
              severity: "REVIEW",
              repository,
              route: route.path,
              method: match.method,
              path: match.frontendPath,
              backendSourceFile: endpoint.sourceFile,
              backendLine: endpoint.line,
            });
          }
          if (securityRequired && !frontendAuthGuard) {
            findings.push({
              code: "PROTECTED_API_USED_FROM_ROUTE_WITHOUT_CLIENT_AUTH_GUARD",
              severity: "REVIEW",
              repository,
              route: route.path,
              method: match.method,
              path: match.frontendPath,
              sourceFile: call.sourceFile,
              line: call.line,
            });
          }
          if (securityRequired && !guards.roleGuardPresent && !guards.permissionGuardPresent) {
            edges.push({
              from: routeId,
              to: endpoint.nodeId,
              type: "backend-authorization-authority-not-mirrored-by-explicit-client-role-guard",
              assurance: "informational-only",
            });
          }
          if (endpoint.signals?.authorization === true) {
            edges.push({ from: endpoint.nodeId, to: routeId, type: "backend-authorization-signal-present", assurance: "static-signal-only" });
          }
        }
      }
    }
  }

  const dedupedFindings = [...new Map(findings.map(item => [
    [item.code, item.repository, item.route, item.method, item.path, item.sourceFile, item.line, item.backendSourceFile].join("|"),
    item,
  ])).values()];

  const counts = {
    frontendRoutes: routeNodes.length,
    frontendApiCallOccurrences: apiCallNodes.length,
    backendEndpoints: backendEndpointNodes.length,
    linkedFrontendCallsToBackendEndpoints: edges.filter(edge => edge.type === "api-call-targets-backend-endpoint").length,
    routesWithAuthenticationGuard: routeNodes.filter(route => route.guards.authenticationGuardPresent).length,
    routesWithRoleGuard: routeNodes.filter(route => route.guards.roleGuardPresent).length,
    routesWithPermissionGuard: routeNodes.filter(route => route.guards.permissionGuardPresent).length,
    backendEndpointsWithAuthenticationSignal: backendEndpointNodes.filter(endpoint => endpoint.signals.authentication).length,
    backendEndpointsWithAuthorizationSignal: backendEndpointNodes.filter(endpoint => endpoint.signals.authorization).length,
    reviewFindings: dedupedFindings.length,
    protectedOperationsMissingBackendAuthSignal: dedupedFindings.filter(item => item.code === "OPENAPI_PROTECTED_OPERATION_MISSING_BACKEND_AUTH_SIGNAL").length,
    protectedOperationsUsedWithoutClientAuthGuard: dedupedFindings.filter(item => item.code === "PROTECTED_API_USED_FROM_ROUTE_WITHOUT_CLIENT_AUTH_GUARD").length,
  };

  return {
    reportType: "LOGISTIC_HUB_CROSS_SYSTEM_AUTHORIZATION_TOPOLOGY",
    schemaVersion: 1,
    versions: {
      backend: versions.backend ?? contracts.versions?.backend ?? null,
      operationalFrontend: versions.operationalFrontend ?? contracts.versions?.operationalFrontend ?? null,
      customerFrontend: versions.customerFrontend ?? contracts.versions?.customerFrontend ?? null,
    },
    semantics: [
      "Edges describe source-level route-to-call-to-endpoint relationships; they do not establish runtime reachability.",
      "Frontend guards are UX/navigation controls, never backend authorization controls.",
      "OpenAPI security requirements describe the declared contract; backend middleware signals are static evidence only.",
      "Role/resource authorization is not inferred from a generic authorization symbol. Resource ownership and action eligibility require service-level and adversarial-test review.",
      "A missing frontend guard is a review candidate, not proof of a security vulnerability. Public routes and shared authenticated layouts need human interpretation.",
      "No role-to-endpoint grant is asserted by this graph because route guard names alone do not expose all runtime role props or backend resource policy.",
    ],
    counts,
    graph: {
      nodes: [...routeNodes, ...apiCallNodes, ...backendEndpointNodes],
      edges,
    },
    findings: dedupedFindings,
  };
}
