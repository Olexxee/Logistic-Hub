import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFailurePropagation } from "../scripts/lib/cross-system-failure-propagation-topology.js";

const runtime = {
  reportType: "LOGISTIC_HUB_RUNTIME_COMPOSITION",
  embeddedWorkers: [{ factory: "createOutboxWorker", startedAtStartup: true }],
};
const integrations = {
  reportType: "LOGISTIC_HUB_EXTERNAL_INTEGRATION_TOPOLOGY",
  providers: [
    { id: "resend", name: "Resend", configKeys: ["RESEND_API_KEY"], sourceFiles: [], activationAndSecurity: ["Configured"] },
    { id: "paystack", name: "Paystack", configKeys: ["PAYMENTS_ENABLED"], sourceFiles: [], activationAndSecurity: ["Blocked"] },
  ],
};
const events = {
  reportType: "LOGISTIC_HUB_RUNTIME_EVENT_TOPOLOGY",
  workers: [
    { id: "email-outbox", factory: "createOutboxWorker", file: "src/shared/jobs/outbox-worker.service.js", startupInvocation: true, shutdownInvocation: true, startupGate: "email configured", retry: { maxAttempts: 8 } },
    { id: "driver-eligibility-alert", factory: "createDriverEligibilityAlertWorker", file: "src/shared/jobs/driver-eligibility-alert-worker.service.js", startupInvocation: false, shutdownInvocation: false, retry: null },
  ],
};
const deployment = {
  reportType: "LOGISTIC_HUB_CROSS_SYSTEM_DEPLOYMENT_TOPOLOGY",
  versions: { backend: "b", operationalFrontend: "o", customerFrontend: "c" },
  graph: { nodes: [
    { id: "runtime:vercel:logistic-frontend", type: "static-web-application", application: "logistic-frontend", repository: "Olexxee/logistic-frontend" },
    { id: "runtime:vercel:logistichub", type: "static-web-application", application: "logistichub", repository: "Olexxee/logistichub" },
  ] },
};

test("maps provider and shared-process failures to affected capabilities", () => {
  const report = analyzeFailurePropagation({ runtime, integrations, events, deployment });
  assert.equal(report.reportType, "LOGISTIC_HUB_CROSS_SYSTEM_FAILURE_PROPAGATION_TOPOLOGY");
  assert.equal(report.versions.customerFrontend, "c");
  assert.equal(report.counts.faultDomains, 5);
  assert.equal(report.counts.workersNotConfirmedStarted, 1);
  assert.equal(report.counts.gatedProviderDependencies, 1);
  assert.equal(report.graph.acyclic, true);
  assert.ok(report.findings.some(item => item.code === "WORKER_FACTORY_PRESENT_BUT_NOT_STARTED" && item.worker === "driver-eligibility-alert"));
  assert.ok(report.graph.edges.some(edge => edge.type === "shared-process-failure-domain"));
  assert.ok(report.scenarios.some(item => item.provider === "Paystack" && item.configurationState === "FEATURE_GATED"));
});

test("rejects mismatched evidence report types", () => {
  assert.throws(() => analyzeFailurePropagation({ runtime: {}, integrations, events, deployment }), /unexpected reportType/);
});
