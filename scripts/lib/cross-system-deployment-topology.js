function parseRewrites(config) {
  return Array.isArray(config?.rewrites) ? config.rewrites.map(item => ({
    source: item.source ?? null,
    destination: item.destination ?? null,
  })) : [];
}
function apiBaseFromClient(source) {
  const match = source.match(/const\s+API_BASE_URL\s*=\s*\(import\.meta\.env\.VITE_API_BASE_URL\s*(?:\|\||\?\?)\s*["']([^"']+)["']/);
  return match?.[1] ?? null;
}
function topo(nodes, edges) {
  const indegree = new Map(nodes.map(node => [node.id, 0]));
  const outgoing = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    if (!indegree.has(edge.from) || !indegree.has(edge.to)) continue;
    outgoing.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }
  const queue = [...nodes.filter(node => indegree.get(node.id) === 0).map(node => node.id)].sort();
  const order = [];
  while (queue.length) {
    const current = queue.shift();
    order.push(current);
    for (const next of outgoing.get(current).sort()) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) { queue.push(next); queue.sort(); }
    }
  }
  return { order, acyclic: order.length === nodes.length, blocked: nodes.map(node => node.id).filter(id => !order.includes(id)).sort() };
}
function workflowNode(repository, path, content) {
  if (!content) return null;
  return {
    id: "ci:" + repository + ":" + path,
    type: "ci-workflow",
    repository,
    path,
    containsExplicitDeployCommand: /\b(?:vercel deploy|render deploy|fly deploy|deployctl deploy)\b/i.test(content),
    evidence: "Repository workflow file",
  };
}
export function analyzeDeploymentTopology({ backend, operational = null, customer = null, versions = {} }) {
  if (!backend?.packageJson || !backend?.serverSource || !backend?.systemTopology) {
    throw new Error("Backend package, server source and system topology evidence are required.");
  }
  const nodes = [];
  const edges = [];
  const findings = [];
  const addNode = node => { if (!nodes.some(existing => existing.id === node.id)) nodes.push(node); };
  const addEdge = edge => edges.push(edge);

  addNode({ id: "repo:Logistic-Hub", type: "source-repository", repository: "Olexxee/Logistic-Hub", commit: versions.backend ?? null });
  addNode({ id: "runtime:render:logistic-hub-api", type: "runtime-service", provider: "Render", serviceName: "Logistic-Hub", url: backend.renderUrl ?? null, configurationEvidence: backend.renderManifestPresent ? "RENDER_MANIFEST" : "EXTERNAL_REFERENCE_ONLY" });
  addNode({ id: "database:neon:postgresql", type: "database", provider: "Neon", engine: "PostgreSQL", configurationEvidence: backend.neonMigrationWorkflow ? "NEON_MIGRATION_WORKFLOW_AND_SYSTEM_DOC" : "SYSTEM_DOC_ONLY" });
  addEdge({ from: "repo:Logistic-Hub", to: "runtime:render:logistic-hub-api", type: "source-for-runtime-service", evidence: "System topology associates this repository with the Render API service; deployment manifest is not committed." });
  addEdge({ from: "database:neon:postgresql", to: "runtime:render:logistic-hub-api", type: "runtime-persistence-dependency", evidence: "Prisma datasource uses DATABASE_URL; system topology identifies Neon PostgreSQL." });
  const hasEmbeddedWorkers = /create(?:Outbox|DriverAssignmentExpiry|DriverEligibilityAlert|IntegrationWebhookDelivery)Worker/.test(backend.serverSource)
    && /mode:\s*"embedded"/.test(backend.serverSource);
  if (hasEmbeddedWorkers) {
    addNode({ id: "workers:backend-embedded", type: "worker-runtime", placement: "same-process-as-backend-api", source: "src/server.js" });
    addEdge({ from: "runtime:render:logistic-hub-api", to: "workers:backend-embedded", type: "hosts-embedded-workers", evidence: "Backend server imports and starts polling workers in the API process." });
  } else {
    findings.push({ code: "EMBEDDED_WORKER_STARTUP_EVIDENCE_NOT_FOUND", severity: "REVIEW", repository: "Olexxee/Logistic-Hub" });
  }

  if (!backend.renderManifestPresent) findings.push({
    code: "BACKEND_RENDER_DEPLOYMENT_NOT_DECLARED_IN_REPOSITORY",
    severity: "REVIEW",
    repository: "Olexxee/Logistic-Hub",
    detail: "Render is referenced by system documentation and frontend API routing, but no render.yaml deployment manifest was found in the backend repository.",
  });

  const backendCi = [
    workflowNode("Logistic-Hub", ".github/workflows/application-topology.yml", backend.applicationTopologyWorkflow),
    workflowNode("Logistic-Hub", ".github/workflows/validate-prisma.yml", backend.prismaWorkflow),
    workflowNode("Logistic-Hub", ".github/workflows/production-neon-migration.yml", backend.neonMigrationWorkflow),
    workflowNode("Logistic-Hub", ".circleci/config.yml", backend.circleCi),
  ].filter(Boolean);
  for (const node of backendCi) {
    addNode(node);
    addEdge({ from: "repo:Logistic-Hub", to: node.id, type: "source-for-ci-workflow" });
  }
  if (!backendCi.length) findings.push({ code: "BACKEND_CI_WORKFLOWS_NOT_FOUND", severity: "REVIEW" });

  const frontends = [
    { key: "operational", repository: "Olexxee/logistic-frontend", appName: "logistic-frontend", input: operational },
    { key: "customer", repository: "Olexxee/logistichub", appName: "logistichub", input: customer },
  ];
  for (const frontend of frontends) {
    if (!frontend.input) {
      findings.push({
        code: "FRONTEND_DEPLOYMENT_EVIDENCE_UNAVAILABLE",
        severity: "INFO",
        repository: frontend.repository,
        detail: "Frontend deployment config was not supplied; this usually means cross-repository checkout was skipped because read-only access was not configured.",
      });
      continue;
    }
    const repoId = "repo:" + frontend.appName;
    const deployId = "runtime:vercel:" + frontend.appName;
    const config = frontend.input.vercelConfig ?? {};
    const rewrites = parseRewrites(config);
    const apiBase = apiBaseFromClient(frontend.input.apiClientSource ?? "");
    const apiProxySource = frontend.input.apiProxyFunctionSource ?? "";
    const hasApiProxy = /process\\.env\\.LOGISTIC_HUB_API_ORIGIN/.test(apiProxySource)
      && /fetch\\(upstreamUrl/.test(apiProxySource)
      && /new URL\\(/.test(apiProxySource);
    addNode({ id: repoId, type: "source-repository", repository: frontend.repository, commit: frontend.input.commit ?? null });
    addNode({
      id: deployId,
      type: "static-web-application",
      provider: "Vercel",
      application: frontend.appName,
      rewrites,
      apiBaseDefault: apiBase,
      configurationEvidence: hasApiProxy ? "VERCEL_JSON_AND_SERVERLESS_API_FUNCTION" : frontend.input.vercelConfig ? "VERCEL_JSON" : "NO_VERCEL_JSON",
    });
    if (hasApiProxy) {
      const proxyId = "runtime:vercel-function:" + frontend.appName + ":api-v1-proxy";
      addNode({
        id: proxyId,
        type: "serverless-api-proxy",
        provider: "Vercel",
        application: frontend.appName,
        sourcePath: "api/v1/[...path].js",
        upstreamEnvironmentVariable: "LOGISTIC_HUB_API_ORIGIN",
        routePrefix: "/api/v1",
      });
      addEdge({ from: deployId, to: proxyId, type: "hosts-serverless-api-proxy", evidence: "Vercel file-system function api/v1/[...path].js reads LOGISTIC_HUB_API_ORIGIN and forwards requests upstream." });
    }
    addEdge({ from: repoId, to: deployId, type: "source-for-frontend-deployment", evidence: "Repository includes Vercel configuration; actual Vercel project linkage was not queried." });

    const ci = workflowNode(frontend.appName, ".github/workflows/ci.yml", frontend.input.ciWorkflow);
    if (ci) {
      addNode(ci);
      addEdge({ from: repoId, to: ci.id, type: "source-for-ci-workflow" });
    }

    const apiRewrite = rewrites.find(item => item.source?.startsWith("/api/v1/") || item.source === "/api/v1/:path*");
    if (apiRewrite?.destination) {
      const match = apiRewrite.destination.match(/^https:\/\/([^/]+)/);
      addEdge({
        from: "runtime:render:logistic-hub-api",
        to: deployId,
        type: "frontend-api-proxy-target",
        target: apiRewrite.destination,
        evidence: "vercel.json API rewrite",
      });
      if (match && backend.renderUrl && !apiRewrite.destination.includes(backend.renderUrl.replace(/^https?:\/\//, ""))) {
        findings.push({
          code: "FRONTEND_API_REWRITE_TARGET_DIFFERS_FROM_DOCUMENTED_BACKEND_URL",
          severity: "REVIEW",
          repository: frontend.repository,
          configuredTargetHost: match[1],
          documentedBackendUrl: backend.renderUrl,
        });
      }
    } else if (hasApiProxy) {
      addEdge({
        from: "runtime:render:logistic-hub-api",
        to: deployId,
        type: "frontend-api-proxy-target",
        target: "LOGISTIC_HUB_API_ORIGIN",
        evidence: "Vercel serverless API proxy reads LOGISTIC_HUB_API_ORIGIN and forwards requests under /api/v1.",
      });
    } else if (apiBase?.startsWith("/")) {
      findings.push({
        code: "RELATIVE_API_BASE_WITHOUT_REPOSITORY_MANAGED_API_REWRITE",
        severity: frontend.key === "operational" ? "REVIEW" : "INFO",
        repository: frontend.repository,
        apiBaseDefault: apiBase,
        detail: "A relative API base requires a Vercel rewrite, file-system API function or equivalent dashboard-managed proxy. No repository-managed proxy was found in the supplied source.",
      });
    }
  }

  if (operational) {
    addEdge({
      from: "runtime:render:logistic-hub-api",
      to: "runtime:vercel:logistic-frontend",
      type: "frontend-api-runtime-dependency",
      evidence: operational.apiProxyFunctionSource
        ? "Operational API client defaults to relative /api/v1; repository includes a Vercel serverless API proxy using LOGISTIC_HUB_API_ORIGIN."
        : "Operational API client defaults to relative /api/v1; repository-managed Vercel API routing was not found.",
    });
  }
  if (customer) {
    addEdge({
      from: "runtime:render:logistic-hub-api",
      to: "runtime:vercel:logistichub",
      type: "frontend-api-runtime-dependency",
      evidence: "Customer Vercel rewrite targets the Render backend URL.",
    });
  }

  const ordering = topo(nodes, edges);
  return {
    reportType: "LOGISTIC_HUB_CROSS_SYSTEM_DEPLOYMENT_TOPOLOGY",
    schemaVersion: 1,
    versions: {
      backend: versions.backend ?? null,
      operationalFrontend: versions.operationalFrontend ?? operational?.commit ?? null,
      customerFrontend: versions.customerFrontend ?? customer?.commit ?? null,
    },
    graph: { nodes, edges, deploymentOrder: ordering.order, acyclic: ordering.acyclic, blockedNodes: ordering.blocked },
    findings,
    counts: {
      repositories: nodes.filter(node => node.type === "source-repository").length,
      runtimeServices: nodes.filter(node => node.type === "runtime-service" || node.type === "static-web-application").length,
      databases: nodes.filter(node => node.type === "database").length,
      ciWorkflows: nodes.filter(node => node.type === "ci-workflow").length,
      serverlessApiProxies: nodes.filter(node => node.type === "serverless-api-proxy").length,
      embeddedWorkerRuntimes: nodes.filter(node => node.type === "worker-runtime").length,
      dependencyEdges: edges.length,
      deploymentGraphAcyclic: ordering.acyclic,
      findings: findings.length,
    },
    interpretation: [
      "This graph is built from repository configuration and architecture documentation; it does not query or prove live Render/Vercel deployment state.",
      "The backend Render service has no repository-managed render.yaml in the inspected source; runtime settings may be configured in the Render dashboard.",
      "A Vercel project node is inferred from repository Vercel configuration, not verified by querying the user's Vercel account.",
      "Repository-managed Vercel rewrites and file-system API functions are inventoried. This source analyzer does not inspect Vercel environment variable values, so a proxy function's upstream secret value and live deployment remain unverified.",
      "CI workflows that validate or upload artifacts are not treated as production deployment workflows unless deployment steps are explicitly present.",
      "The deployment order is provider-before-consumer based on dependency edges; it is not an instruction to deploy production resources without a release plan.",
    ],
  };
}
