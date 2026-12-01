function requireReport(report, type, label) {
  if (report?.reportType !== type) throw new Error(label + " report has an unexpected reportType.");
}
function addNode(nodes, node) {
  if (!nodes.some(existing => existing.id === node.id)) nodes.push(node);
}
function addEdge(edges, from, to, type, evidence, extra = {}) {
  if (!edges.some(edge => edge.from === from && edge.to === to && edge.type === type)) {
    edges.push({ from, to, type, evidence, ...extra });
  }
}
function topologicalOrder(nodes, edges) {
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
function workerCapability(workerId) {
  return ({
    "email-outbox": ["transactional-email-delivery"],
    "partner-webhook-delivery": ["partner-shipment-event-delivery"],
    "driver-assignment-expiry": ["driver-assignment-reservation-expiry"],
    "driver-eligibility-alert": ["driver-eligibility-alerting"],
  })[workerId] ?? [];
}
function providerCapability(providerId) {
  return ({
    "google-maps": ["geocoding-and-route-computation"],
    "resend": ["transactional-email-delivery"],
    "paystack": ["payment-initialization-and-refunds"],
    "cloudinary": ["media-upload-download-delete"],
    "firebase-storage": ["legacy-firebase-media-access"],
    "partner-webhooks": ["partner-shipment-event-delivery"],
  })[providerId] ?? [];
}
export function analyzeFailurePropagation({ runtime, integrations, events, deployment, versions = {} }) {
  requireReport(runtime, "LOGISTIC_HUB_RUNTIME_COMPOSITION", "Runtime composition");
  requireReport(integrations, "LOGISTIC_HUB_EXTERNAL_INTEGRATION_TOPOLOGY", "External integration");
  requireReport(events, "LOGISTIC_HUB_RUNTIME_EVENT_TOPOLOGY", "Runtime event");
  requireReport(deployment, "LOGISTIC_HUB_CROSS_SYSTEM_DEPLOYMENT_TOPOLOGY", "Deployment topology");

  const nodes = [];
  const edges = [];
  const findings = [];
  const scenarios = [];
  const addCapability = id => addNode(nodes, { id: "capability:" + id, type: "business-capability", capability: id });

  addNode(nodes, { id: "fault:render-process", type: "fault-domain", provider: "Render", scope: "single-backend-service-process", failureMode: "process unavailable, restart loop, out-of-memory or failed health check" });
  addNode(nodes, { id: "component:backend-api", type: "runtime-component", component: "backend-api", placement: "Render service" });
  addEdge(edges, "fault:render-process", "component:backend-api", "failure-propagates-to", "Backend API is hosted by the Render service.");
  addCapability("db-backed-api-operations");
  addEdge(edges, "component:backend-api", "capability:db-backed-api-operations", "serves-capability", "Backend Express API serves both frontend applications.");
  scenarios.push({
    faultDomain: "fault:render-process",
    provider: "Render",
    failureMode: "backend service process unavailable, crash loop, out-of-memory or failed health checks",
    impact: "Backend API and every worker in the same process become unavailable together.",
    configurationState: "DOCUMENTED_RUNTIME_BOUNDARY_NOT_LIVE_VERIFIED",
    recoveryEvidence: null,
  });

  addNode(nodes, { id: "fault:neon-postgresql", type: "fault-domain", provider: "Neon PostgreSQL", scope: "primary-database", failureMode: "connection failure, unavailable compute, exhausted connections or query failure" });
  addEdge(edges, "fault:neon-postgresql", "component:backend-api", "failure-propagates-to", "Prisma datasource uses DATABASE_URL and the database is the backend's primary persistence boundary.");
  addEdge(edges, "fault:neon-postgresql", "capability:db-backed-api-operations", "degrades-capability", "DB-backed API operations depend on primary persistence.", { impact: "broad" });
  scenarios.push({
    faultDomain: "fault:neon-postgresql",
    provider: "Neon PostgreSQL",
    failureMode: "database unavailable, unreachable or rejecting connections/queries",
    impact: "DB-backed API operations and durable worker queue processing are degraded; health-only routes may have different behavior.",
    configurationState: "DOCUMENTED_DATABASE_BOUNDARY_NOT_LIVE_VERIFIED",
    recoveryEvidence: null,
  });

  const workerById = new Map((events.workers ?? []).map(worker => [worker.id, worker]));
  const embedded = new Set((runtime.embeddedWorkers ?? []).filter(worker => worker.startedAtStartup).map(worker => worker.factory));
  for (const worker of events.workers ?? []) {
    const id = "component:worker:" + worker.id;
    const started = worker.startupInvocation === true && embedded.has(worker.factory);
    addNode(nodes, {
      id,
      type: "runtime-worker",
      worker: worker.id,
      factory: worker.factory,
      sourceFile: worker.file,
      startupInvocation: worker.startupInvocation,
      shutdownInvocation: worker.shutdownInvocation,
      activeAtStartup: started,
      startupGate: worker.startupGate,
      retry: worker.retry ?? null,
    });
    addEdge(edges, "fault:render-process", id, "shared-process-failure-domain", "Worker runs inside the backend API process; a process-level failure affects both.", { sharedFailureDomain: true });
    addEdge(edges, "fault:neon-postgresql", id, "failure-propagates-to", "Worker persistence and queue claims use the primary database.");
    for (const capability of workerCapability(worker.id)) {
      addCapability(capability);
      addEdge(edges, id, "capability:" + capability, "supports-capability", "Worker output and durable event pipeline evidence.");
    }
    if (!started) findings.push({
      code: "WORKER_FACTORY_PRESENT_BUT_NOT_STARTED",
      severity: "REVIEW",
      worker: worker.id,
      factory: worker.factory,
      sourceFile: worker.file,
      startupInvocation: worker.startupInvocation,
      shutdownInvocation: worker.shutdownInvocation,
      detail: "A worker factory is inventoried but no matching startup invocation was confirmed in the runtime composition report. Confirm whether intentionally dormant before changing wiring.",
    });
    if (worker.startupInvocation && !worker.shutdownInvocation) findings.push({
      code: "WORKER_STARTUP_WITHOUT_SHUTDOWN_INVOCATION",
      severity: "REVIEW",
      worker: worker.id,
      factory: worker.factory,
      sourceFile: worker.file,
    });
  }

  const providerById = new Map((integrations.providers ?? []).map(provider => [provider.id, provider]));
  const providerScenarios = [
    { id: "resend", mode: "provider unavailable or throttling", impact: "Transactional email is delayed; outbox retry/dead-letter policy applies.", recovery: workerById.get("email-outbox")?.retry ?? null },
    { id: "partner-webhooks", mode: "partner endpoint unreachable, DNS invalid or TLS/network failure", impact: "Partner event delivery is retried and may reach DEAD; source booking/event persistence remains separate.", recovery: workerById.get("partner-webhook-delivery")?.retry ?? null },
    { id: "google-maps", mode: "Maps API unavailable, quota exhausted or key invalid", impact: "Geocoding, Places and route-computation flows may fail or degrade; fallback behavior is not asserted by this graph.", recovery: null },
    { id: "paystack", mode: "payment provider unavailable", impact: "Payment paths are currently blocked by the backend environment contract; this is a gated dependency, not an active production path.", recovery: null, gated: true },
    { id: "cloudinary", mode: "media storage unavailable or credentials invalid", impact: "Cloudinary-backed media operations may fail; booking/dispatch continuity is not inferred.", recovery: null },
    { id: "firebase-storage", mode: "legacy object storage or service-account failure", impact: "Assets stored under the legacy Firebase adapter may be unavailable; other media backends are separate.", recovery: null },
  ];
  for (const scenario of providerScenarios) {
    const provider = providerById.get(scenario.id);
    if (!provider) continue;
    const faultId = "fault:provider:" + scenario.id;
    addNode(nodes, {
      id: faultId,
      type: "fault-domain",
      provider: provider.name,
      configurationKeys: provider.configKeys,
      sourceFiles: provider.sourceFiles,
      configurationState: scenario.gated ? "FEATURE_GATED" : "CONFIGURATION_NOT_LIVE_VERIFIED",
      failureMode: scenario.mode,
    });
    const capabilities = providerCapability(scenario.id);
    const providerWorker = ({
      resend: "email-outbox",
      "partner-webhooks": "partner-webhook-delivery",
    })[scenario.id];
    if (providerWorker && workerById.has(providerWorker)) {
      addEdge(edges, faultId, "component:worker:" + providerWorker, "failure-propagates-to", provider.dataBoundary, {
        impact: scenario.gated ? "gated-not-currently-active" : "feature-scoped",
        recovery: scenario.recovery,
      });
    }
    for (const capability of capabilities) {
      addCapability(capability);
      addEdge(edges, faultId, "capability:" + capability, "degrades-capability", provider.dataBoundary, {
        impact: scenario.gated ? "gated-not-currently-active" : "feature-scoped",
        recovery: scenario.recovery,
      });
    }
    scenarios.push({
      faultDomain: faultId,
      provider: provider.name,
      failureMode: scenario.mode,
      impact: scenario.impact,
      configurationState: scenario.gated ? "FEATURE_GATED" : "NOT_LIVE_VERIFIED",
      recoveryEvidence: scenario.recovery,
      activationAndSecurity: provider.activationAndSecurity ?? [],
    });
  }

  const frontendNodes = (deployment.graph?.nodes ?? []).filter(node => node.type === "static-web-application");
  for (const frontend of frontendNodes) {
    const faultId = "fault:" + frontend.id;
    const componentId = "component:" + frontend.application;
    addNode(nodes, { id: faultId, type: "fault-domain", provider: "Vercel", application: frontend.application, failureMode: "frontend deployment unavailable, asset delivery failure or client-side runtime error" });
    addNode(nodes, { id: componentId, type: "frontend-component", application: frontend.application, repository: frontend.repository });
    addEdge(edges, faultId, componentId, "failure-propagates-to", "Vercel hosts this frontend application.");
    const capability = frontend.application === "logistichub" ? "customer-web-journeys" : "operational-workspaces";
    const apiCapability = frontend.application === "logistichub" ? "customer-api-backed-journeys" : "operational-api-backed-workspaces";
    addCapability(capability);
    addCapability(apiCapability);
    addEdge(edges, componentId, "capability:" + capability, "blocks-capability", "The corresponding frontend is unavailable; backend services remain a separate fault domain.");
    addEdge(edges, componentId, "capability:" + apiCapability, "blocks-capability", "Frontend assets/client runtime are unavailable.");
    addEdge(edges, "component:backend-api", "capability:" + apiCapability, "degrades-capability", "Backend API failure breaks data/actions while a separately hosted frontend shell may still load.");
    scenarios.push({
      faultDomain: faultId,
      provider: "Vercel",
      failureMode: "frontend application unavailable",
      impact: frontend.application === "logistichub" ? "Customer web journeys are unavailable; operational frontend and backend may remain available." : "Admin, Driver, Support, Partner and Hub web workspaces are unavailable; Customer frontend and backend may remain available.",
      configurationState: "SOURCE_CONFIG_ONLY",
      recoveryEvidence: null,
    });
  }

  const ordering = topologicalOrder(nodes, edges);
  if (!ordering.acyclic) findings.push({
    code: "FAILURE_PROPAGATION_GRAPH_CYCLE",
    severity: "REVIEW",
    blockedNodes: ordering.blocked,
    detail: "Failure impact graph should be acyclic; inspect the cycle rather than forcing an order.",
  });
  const counts = {
    faultDomains: nodes.filter(node => node.type === "fault-domain").length,
    runtimeComponents: nodes.filter(node => ["runtime-component", "runtime-worker", "frontend-component"].includes(node.type)).length,
    businessCapabilities: nodes.filter(node => node.type === "business-capability").length,
    propagationEdges: edges.length,
    failureScenarios: scenarios.length,
    workers: (events.workers ?? []).length,
    workersNotConfirmedStarted: findings.filter(item => item.code === "WORKER_FACTORY_PRESENT_BUT_NOT_STARTED").length,
    gatedProviderDependencies: scenarios.filter(item => item.configurationState === "FEATURE_GATED").length,
    graphAcyclic: ordering.acyclic,
    reviewFindings: findings.length,
  };
  return {
    reportType: "LOGISTIC_HUB_CROSS_SYSTEM_FAILURE_PROPAGATION_TOPOLOGY",
    schemaVersion: 1,
    versions: {
      backend: versions.backend ?? deployment.versions?.backend ?? null,
      operationalFrontend: versions.operationalFrontend ?? deployment.versions?.operationalFrontend ?? null,
      customerFrontend: versions.customerFrontend ?? deployment.versions?.customerFrontend ?? null,
    },
    graph: { nodes, edges, topologicalOrder: ordering.order, blockedNodes: ordering.blocked, acyclic: ordering.acyclic },
    scenarios,
    findings,
    counts,
    interpretation: [
      "This is a source-derived failure-impact model, not an observed incident history, SLO, uptime or chaos-test result.",
      "Failure propagation edges express architectural dependency or shared process placement; they do not prove every request fails identically.",
      "Provider failure impacts are scoped to the documented integration boundary; fallback behavior is unknown unless explicit source evidence is added.",
      "Retry/dead-letter evidence is attached only where the runtime event analyzer identifies it. No recovery guarantee is inferred for other providers.",
      "The Paystack dependency is marked feature-gated because the backend environment contract currently blocks PAYMENTS_ENABLED=true.",
      "The driver eligibility alert worker is flagged when a factory exists without a confirmed startup invocation; it is not automatically enabled.",
      "Live Render, Vercel, Neon and provider settings were not queried or changed.",
    ],
  };
}
