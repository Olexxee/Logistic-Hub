const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);

export function normalizeApiPath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().split("?")[0]
    .replace(/\$\{[^}]*\}/g, "{}")
    .replace(/:([A-Za-z0-9_]+)/g, "{}")
    .replace(/\{[^{}]*\}/g, "{}")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "");
  return normalized.startsWith("/") ? normalized || "/" : "/" + (normalized || "");
}

function normalizeMountedPath(value) {
  if (typeof value !== "string") return null;
  return normalizeApiPath(value.replace(/^\/api\/v1(?=\/|$)/, "") || "/");
}

function hasRequiredHeader(parameters, name) {
  return (parameters ?? []).some(parameter =>
    parameter?.in === "header" &&
    String(parameter.name ?? "").toLowerCase() === name.toLowerCase() &&
    parameter.required === true
  );
}

function collectOpenApiOperations(api) {
  const operations = [];
  for (const [path, pathItem] of Object.entries(api.paths ?? {})) {
    for (const [method, operation] of Object.entries(pathItem ?? {})) {
      const upperMethod = method.toUpperCase();
      if (!HTTP_METHODS.has(upperMethod) || !operation || typeof operation !== "object") continue;
      const parameters = [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])];
      operations.push({
        key: upperMethod + " " + normalizeApiPath(path),
        method: upperMethod,
        path,
        normalizedPath: normalizeApiPath(path),
        operationId: operation.operationId ?? null,
        implementationStatus: operation["x-implementation-status"] ?? "UNSPECIFIED",
        securityRequired: (operation.security ?? api.security ?? []).length > 0,
        idempotencyKeyRequired: hasRequiredHeader(parameters, "Idempotency-Key"),
        csrfHeaderRequired: hasRequiredHeader(parameters, "X-Auth-CSRF"),
      });
    }
  }
  return operations;
}

function collectMountedOperations(http) {
  return (http?.endpoints ?? [])
    .filter(endpoint => HTTP_METHODS.has(String(endpoint.method).toUpperCase()))
    .map(endpoint => {
      const method = String(endpoint.method).toUpperCase();
      const normalizedPath = normalizeMountedPath(endpoint.fullPath);
      return {
        method,
        path: endpoint.fullPath,
        normalizedPath,
        key: method + " " + normalizedPath,
        sourceFile: endpoint.sourceFile,
        line: endpoint.line,
      };
    });
}

function frontendSources(report, repository) {
  return (report?.apiCalls ?? []).map(call => {
    const pathAlternatives = Array.isArray(call.pathAlternatives) && call.pathAlternatives.length
      ? call.pathAlternatives
      : call.path ? [call.path] : [];
    const methodAlternatives = Array.isArray(call.methodAlternatives) && call.methodAlternatives.length
      ? call.methodAlternatives.map(method => String(method).toUpperCase())
      : call.method ? [String(call.method).toUpperCase()] : [];
    const methodPathAlternatives = Array.isArray(call.methodPathAlternatives) && call.methodPathAlternatives.length
      ? call.methodPathAlternatives.map(item => ({
        method: item.method ? String(item.method).toUpperCase() : null,
        path: item.path ?? null,
      }))
      : pathAlternatives.flatMap(path => methodAlternatives.map(method => ({ method, path })));
    return {
      repository,
      sourceFile: call.sourceFile,
      line: call.line,
      client: call.client,
      method: call.method ? String(call.method).toUpperCase() : null,
      methodAlternatives,
      methodPathAlternatives,
      methodExpression: call.methodExpression ?? null,
      pathExpression: call.pathExpression ?? null,
      pathAlternatives,
      idempotencyKeySignal: Boolean(call.idempotencyKeySignal),
      authenticatedFalse: Boolean(call.authenticatedFalse),
      csrfProtectedSignal: Boolean(call.csrfProtectedSignal),
    };
  });
}

export function analyzeCrossRepositoryContracts({ api, operational, customer, http, versions = {} }) {
  const backendOpenApiOperations = collectOpenApiOperations(api);
  const backendMountedOperations = collectMountedOperations(http);
  const openApiByKey = new Map(backendOpenApiOperations.map(operation => [operation.key, operation]));
  const openApiByPath = new Map();
  for (const operation of backendOpenApiOperations) {
    if (!openApiByPath.has(operation.normalizedPath)) openApiByPath.set(operation.normalizedPath, []);
    openApiByPath.get(operation.normalizedPath).push(operation);
  }
  const mountedByKey = new Map(backendMountedOperations.map(operation => [operation.key, operation]));
  const frontendCalls = [
    ...frontendSources(operational, "logistic-frontend"),
    ...frontendSources(customer, "logistichub"),
  ];
  const frontendCallSites = [];
  const findings = [];
  const usedOpenApiKeys = new Set();

  for (const call of frontendCalls) {
    if (!call.pathAlternatives.length) {
      frontendCallSites.push({ ...call, normalizedPaths: [], matches: [], status: "UNRESOLVED_PATH" });
      findings.push({
        code: "UNRESOLVED_FRONTEND_PATH",
        severity: "REVIEW",
        repository: call.repository,
        sourceFile: call.sourceFile,
        line: call.line,
        method: call.method,
        pathExpression: call.pathExpression,
      });
      continue;
    }

    if (!call.methodPathAlternatives.length) {
      frontendCallSites.push({ ...call, normalizedPaths: [], matches: [], status: "UNRESOLVED_METHOD" });
      findings.push({
        code: "UNRESOLVED_FRONTEND_METHOD",
        severity: "REVIEW",
        repository: call.repository,
        sourceFile: call.sourceFile,
        line: call.line,
        methodExpression: call.methodExpression ?? null,
        pathExpression: call.pathExpression,
      });
      continue;
    }

    const normalizedPaths = [...new Set(call.pathAlternatives.map(normalizeApiPath).filter(Boolean))];
    const matches = [];
    for (const alternative of call.methodPathAlternatives) {
      const method = alternative.method;
      const normalizedPath = normalizeApiPath(alternative.path);
      if (!method || !normalizedPath) continue;
      const key = method + " " + normalizedPath;
      const operation = openApiByKey.get(key);
      const samePathOperations = openApiByPath.get(normalizedPath) ?? [];
      const mounted = mountedByKey.get(key) ?? null;
      if (operation) usedOpenApiKeys.add(key);

      let status = "MATCHED_DOCUMENTED_AND_MOUNTED";
      if (!operation && samePathOperations.length) status = "METHOD_NOT_DOCUMENTED";
      else if (!operation) status = "NO_OPENAPI_CONTRACT";
      else if (!mounted) status = "DOCUMENTED_BUT_NOT_FOUND_IN_MOUNTED_ROUTE_GRAPH";
      else if (operation.implementationStatus !== "implemented") status = "DOCUMENTED_OPERATION_NOT_IMPLEMENTED";

      matches.push({
        method,
        frontendPath: normalizedPath,
        status,
        operationId: operation?.operationId ?? null,
        backendPath: operation?.path ?? null,
        implementationStatus: operation?.implementationStatus ?? null,
        mountedSourceFile: mounted?.sourceFile ?? null,
        mountedLine: mounted?.line ?? null,
        securityRequired: operation?.securityRequired ?? null,
        idempotencyKeyRequired: operation?.idempotencyKeyRequired ?? null,
        csrfHeaderRequired: operation?.csrfHeaderRequired ?? null,
      });

      if (status !== "MATCHED_DOCUMENTED_AND_MOUNTED") {
        findings.push({
          code: status,
          severity: "REVIEW",
          repository: call.repository,
          sourceFile: call.sourceFile,
          line: call.line,
          method,
          frontendPath: normalizedPath,
          backendPath: operation?.path ?? null,
          operationId: operation?.operationId ?? null,
        });
      }
      if (operation?.securityRequired && call.authenticatedFalse) {
        findings.push({
          code: "FRONTEND_MARKS_AUTHENTICATION_DISABLED_FOR_PROTECTED_OPERATION",
          severity: "REVIEW",
          repository: call.repository,
          sourceFile: call.sourceFile,
          line: call.line,
          method,
          frontendPath: normalizedPath,
          operationId: operation.operationId,
        });
      }
      if (operation?.idempotencyKeyRequired && !call.idempotencyKeySignal) {
        findings.push({
          code: "REQUIRED_IDEMPOTENCY_HEADER_SIGNAL_NOT_FOUND",
          severity: "REVIEW",
          repository: call.repository,
          sourceFile: call.sourceFile,
          line: call.line,
          method,
          frontendPath: normalizedPath,
          operationId: operation.operationId,
        });
      }
      if (operation?.csrfHeaderRequired && !call.csrfProtectedSignal) {
        findings.push({
          code: "REQUIRED_CSRF_HEADER_SIGNAL_NOT_FOUND",
          severity: "REVIEW",
          repository: call.repository,
          sourceFile: call.sourceFile,
          line: call.line,
          method,
          frontendPath: normalizedPath,
          operationId: operation.operationId,
        });
      }
    }
    frontendCallSites.push({
      ...call,
      normalizedPaths,
      matches,
      status: matches.length > 0 && matches.every(match => match.status === "MATCHED_DOCUMENTED_AND_MOUNTED")
        ? "MATCHED"
        : "REVIEW_REQUIRED",
    });
  }

  const mountedMissingOpenApi = backendMountedOperations.filter(operation => !openApiByKey.has(operation.key));
  for (const operation of mountedMissingOpenApi) {
    findings.push({
      code: "MOUNTED_BACKEND_ROUTE_MISSING_OPENAPI_CONTRACT",
      severity: "REVIEW",
      method: operation.method,
      backendPath: operation.normalizedPath,
      sourceFile: operation.sourceFile,
      line: operation.line,
    });
  }

  const unusedOpenApiOperations = backendOpenApiOperations.filter(operation => !usedOpenApiKeys.has(operation.key));
  const variants = frontendCallSites.flatMap(call => call.matches);
  const counts = {
    frontendCallSites: frontendCalls.length,
    frontendPathVariants: variants.length + frontendCallSites.filter(call => call.status === "UNRESOLVED_PATH").length,
    matchedDocumentedAndMounted: variants.filter(match => match.status === "MATCHED_DOCUMENTED_AND_MOUNTED").length,
    noOpenApiContract: variants.filter(match => match.status === "NO_OPENAPI_CONTRACT").length,
    methodNotDocumented: variants.filter(match => match.status === "METHOD_NOT_DOCUMENTED").length,
    documentedButNotMounted: variants.filter(match => match.status === "DOCUMENTED_BUT_NOT_FOUND_IN_MOUNTED_ROUTE_GRAPH").length,
    documentedButNotImplemented: variants.filter(match => match.status === "DOCUMENTED_OPERATION_NOT_IMPLEMENTED").length,
    unresolvedFrontendPaths: frontendCallSites.filter(call => call.status === "UNRESOLVED_PATH").length,
    backendOpenApiOperations: backendOpenApiOperations.length,
    backendMountedOperations: backendMountedOperations.length,
    mountedBackendRoutesMissingOpenApi: mountedMissingOpenApi.length,
    openApiOperationsNotReferencedByFrontends: unusedOpenApiOperations.length,
    reviewFindings: findings.length,
  };

  return {
    reportType: "LOGISTIC_HUB_CROSS_REPOSITORY_CONTRACT_TOPOLOGY",
    schemaVersion: 1,
    versions: {
      backend: versions.backend ?? null,
      operationalFrontend: versions.operationalFrontend ?? null,
      customerFrontend: versions.customerFrontend ?? null,
    },
    source: "Static comparison of backend OpenAPI operations, recursively expanded Express route registrations and two frontend TypeScript API call inventories.",
    counts,
    frontendCallSites,
    backendOpenApiOperations,
    backendMountedOperations,
    unusedOpenApiOperations,
    findings,
    interpretation: [
      "A path/method match is a routing-contract signal only; it does not prove request/response schema, authorization, business-rule, lifecycle or production compatibility.",
      "A mounted endpoint is a source registration, not proof it is reachable or enabled in production.",
      "A frontend API call not found in OpenAPI may be a stale client, a missing contract or an analyzer limitation; review before changing code.",
      "An OpenAPI operation not referenced by either frontend may be used by another client, integration, mobile app or administrative process.",
      "Authentication, CSRF and idempotency findings are source-level signal comparisons, not vulnerability assertions.",
      "Template path parameters are normalized by segment shape; parameter names and runtime encoding are not compared.",
      "Dynamic imports, direct fetch calls and API clients outside the analyzed shared wrappers may be absent from the frontend inventories.",
    ],
  };
}
