import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectedGraph, topologicalSort } from "../src/shared/architecture/dependency-graph.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = async file => readFile(path.join(ROOT, file), "utf8");
const [server, notifications, outbox, outboxWorker, projector, shipmentService, webhookWorker, expiryWorker, eligibilityWorker] = await Promise.all([
  read("src/server.js"),
  read("src/modules/notifications/notifications.service.js"),
  read("src/shared/jobs/outbox.service.js"),
  read("src/shared/jobs/outbox-worker.service.js"),
  read("src/modules/integrations/integration-shipment-events.projector.js"),
  read("src/modules/integrations/integration-shipment.service.js"),
  read("src/shared/jobs/integration-webhook-delivery-worker.service.js"),
  read("src/shared/jobs/driver-assignment-expiry.service.js"),
  read("src/shared/jobs/driver-eligibility-alert-worker.service.js"),
]);

function requireEvidence(source, pattern, label) {
  if (!pattern.test(source)) throw new Error("Required source evidence missing: " + label);
}
function hasCall(source, name) {
  return new RegExp("\\\\b" + name + "\\\\s*\\\\(\\\\s*\\\\);").test(source);
}
function workerStatus(startFunction, stopFunction) {
  const startupRegion = server.slice(server.indexOf('server.on("listening"'));
  const shutdownRegion = server.slice(server.indexOf("async function shutdown"));
  return {
    startFunction,
    startupInvocation: hasCall(startupRegion, startFunction),
    stopFunction,
    shutdownInvocation: hasCall(shutdownRegion, stopFunction),
  };
}

requireEvidence(notifications, /enqueueEmailInTransaction\s*\(/, "notification service enqueues transactional email");
requireEvidence(outbox, /const EMAIL_TOPIC = "email\.send"/, "email outbox topic");
requireEvidence(outboxWorker, /job\.topic !== "email\.send"/, "email outbox topic consumer");
requireEvidence(outboxWorker, /email\.send\s*\(/, "email provider invocation");
requireEvidence(projector, /integrationShipmentEvent\.create\s*\(/, "integration shipment event persistence");
requireEvidence(projector, /integrationWebhookDelivery\.createMany\s*\(/, "transactional webhook delivery fan-out");
requireEvidence(webhookWorker, /integrationWebhookDelivery\.findUnique\s*\(/, "webhook delivery record consumer");
requireEvidence(webhookWorker, /sendRequest\s*\(/, "external webhook delivery");
requireEvidence(shipmentService, /projectIntegrationShipmentEvent\s*\(/, "shipment workflow invokes event projector");
requireEvidence(expiryWorker, /eventType:\s*"ASSIGNMENT_PAYMENT_WINDOW_EXPIRED"/, "assignment expiry booking event");
requireEvidence(eligibilityWorker, /operationalCase\.create\s*\(/, "driver eligibility operational case creation");
requireEvidence(eligibilityWorker, /notification\.create\s*\(/, "driver eligibility notifications");

const workers = [
  {
    id: "email-outbox",
    factory: "createOutboxWorker",
    start: "startOutboxWorker",
    stop: "stopOutboxWorker",
    file: "src/shared/jobs/outbox-worker.service.js",
    storage: ["OutboxJob"],
    outputs: ["Resend email API", "Notification.emailStatus"],
    startupGate: "emailService.configured",
    retry: { maxAttempts: 8, strategy: "exponential", initialDelayMs: 1000, capMs: 3600000, terminalState: "DEAD" },
  },
  {
    id: "driver-assignment-expiry",
    factory: "createDriverAssignmentExpiryWorker",
    start: "startDriverAssignmentExpiryWorker",
    stop: "stopDriverAssignmentExpiryWorker",
    file: "src/shared/jobs/driver-assignment-expiry.service.js",
    storage: ["DriverAssignment", "PaymentAttempt"],
    outputs: ["BookingEvent", "DriverOffer", "DeliveryLeg"],
    startupGate: "database connection check resolves",
    retry: { strategy: "polling backoff", activeIntervalMs: 30000, idleIntervalMs: 60000, failureCapMs: 300000 },
  },
  {
    id: "partner-webhook-delivery",
    factory: "createIntegrationWebhookDeliveryWorker",
    start: "startWebhookDeliveryWorker",
    stop: "stopWebhookDeliveryWorker",
    file: "src/shared/jobs/integration-webhook-delivery-worker.service.js",
    storage: ["IntegrationWebhookDelivery", "IntegrationShipmentEvent", "IntegrationWebhookEndpoint"],
    outputs: ["Partner-configured HTTPS endpoint"],
    startupGate: "WEBHOOK_SECRET_ENCRYPTION_KEY is configured",
    retry: { maxAttempts: 8, strategy: "exponential", initialDelayMs: 1000, capMs: 3600000, terminalState: "DEAD" },
  },
  {
    id: "driver-eligibility-alert",
    factory: "createDriverEligibilityAlertWorker",
    start: "startDriverEligibilityAlertWorker",
    stop: "stopDriverEligibilityAlertWorker",
    file: "src/shared/jobs/driver-eligibility-alert-worker.service.js",
    storage: ["DriverAssignment"],
    outputs: ["OperationalCase", "Notification", "OperationalAuditEvent"],
    startupGate: "no startup invocation found in inspected server entrypoint",
    retry: { strategy: "polling backoff", activeIntervalMs: 60000, failureCapMs: 300000 },
  },
].map(worker => ({
  ...worker,
  ...workerStatus(worker.start, worker.stop),
}));

const pipelines = [
  {
    id: "transactional-email",
    direction: "producer -> durable outbox -> worker -> provider",
    nodes: ["NotificationService", "OutboxJob", "OutboxWorker", "Resend"],
    edges: [
      { from: "NotificationService", to: "OutboxJob", evidence: "enqueueEmailInTransaction within the notification transaction" },
      { from: "OutboxJob", to: "OutboxWorker", evidence: "worker claims pending/expired-lease outbox_jobs rows" },
      { from: "OutboxWorker", to: "Resend", evidence: "email.send invokes the configured Resend adapter" },
    ],
    guarantees: [
      "Notification and email outbox intent are committed in one database transaction.",
      "Outbox payload is encrypted and idempotencyKey is unique.",
      "Worker leases rows, retries failures and marks terminal jobs DEAD.",
    ],
  },
  {
    id: "integration-shipment-webhooks",
    direction: "booking event -> projected event -> delivery fan-out -> worker -> partner",
    nodes: ["BookingEvent", "IntegrationShipmentEvent", "IntegrationWebhookDelivery", "WebhookDeliveryWorker", "PartnerEndpoint"],
    edges: [
      { from: "BookingEvent", to: "IntegrationShipmentEvent", evidence: "projectIntegrationShipmentEvent maps supported source event types" },
      { from: "IntegrationShipmentEvent", to: "IntegrationWebhookDelivery", evidence: "delivery rows are created in the same operational transaction" },
      { from: "IntegrationWebhookDelivery", to: "WebhookDeliveryWorker", evidence: "worker claims pending or expired-lease delivery rows" },
      { from: "WebhookDeliveryWorker", to: "PartnerEndpoint", evidence: "HTTPS POST with signed event, DNS validation and IP pinning" },
    ],
    guarantees: [
      "Event sequence is incremented and persisted before fan-out.",
      "Event and delivery fan-out are part of the same transaction.",
      "Delivery uses pinned secret versions, HTTPS-only destinations and public-address DNS checks.",
      "Retryable failures are rescheduled; terminal failures are marked DEAD; replay is audited and rate-limited.",
    ],
  },
];

for (const pipeline of pipelines) {
  const graph = buildDirectedGraph({
    nodes: pipeline.nodes.map(id => ({ id })),
    edges: pipeline.edges.map(edge => ({ from: edge.from, to: edge.to })),
  });
  const ordering = topologicalSort(graph);
  pipeline.graph = {
    acyclic: ordering.acyclic,
    topologicalOrder: ordering.order,
    stronglyConnectedComponents: ordering.cycles,
  };
}

const report = {
  reportType: "LOGISTIC_HUB_RUNTIME_EVENT_TOPOLOGY",
  schemaVersion: 1,
  source: "Static source evidence from notification, outbox, booking-event projection, webhook and embedded-worker implementations.",
  edgeSemantics: "producer or durable record -> consumer",
  counts: {
    durableEventPipelines: pipelines.length,
    workerFactories: workers.length,
    workersWithStartupInvocation: workers.filter(worker => worker.startupInvocation).length,
    workersWithoutStartupInvocation: workers.filter(worker => !worker.startupInvocation).length,
    workersWithShutdownInvocation: workers.filter(worker => worker.shutdownInvocation).length,
    workersWithoutShutdownInvocation: workers.filter(worker => !worker.shutdownInvocation).length,
    eventPipelineEdges: pipelines.reduce((sum, pipeline) => sum + pipeline.edges.length, 0),
  },
  pipelines,
  workers,
  observedStandaloneEvents: [{
    eventType: "ASSIGNMENT_PAYMENT_WINDOW_EXPIRED",
    producer: "src/shared/jobs/driver-assignment-expiry.service.js",
    persistence: "BookingEvent",
    downstreamProjection: "Not included in the current integration shipment event type map.",
    interpretation: "Recorded as a booking audit/lifecycle event; this report does not infer a missing consumer.",
  }],
  interpretation: [
    "The report models only source paths with explicit producer/consumer evidence; it is not a complete domain event catalogue.",
    "A worker factory is not proof of startup. Startup and shutdown invocations are checked separately in src/server.js.",
    "The driver eligibility alert worker has a factory and start/stop functions but no startup or shutdown invocation in the inspected server entrypoint. Confirm whether it is intentionally dormant or missing wiring; do not enable it without operational approval and lifecycle tests.",
    "State-machine cycles and event-delivery retry cycles are legitimate. Topological sorting is applied only to the acyclic producer/consumer pipeline graph, not to the state machines.",
    "The graph does not prove production feature gates, provider availability, successful delivery or live database state.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Durable event pipelines: " + report.counts.durableEventPipelines,
    "Worker factories: " + report.counts.workerFactories,
    "Workers with startup invocation: " + report.counts.workersWithStartupInvocation,
    "Workers without startup invocation: " + report.counts.workersWithoutStartupInvocation,
    "Workers with shutdown invocation: " + report.counts.workersWithShutdownInvocation,
    "Workers without shutdown invocation: " + report.counts.workersWithoutShutdownInvocation,
    "Producer/consumer edges: " + report.counts.eventPipelineEdges,
    ...workers.map(worker => worker.id + ": startup=" + worker.startupInvocation + ", shutdown=" + worker.shutdownInvocation),
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
