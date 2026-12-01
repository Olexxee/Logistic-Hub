import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("runtime event topology maps durable producers to consumers and checks worker lifecycle", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-event-topology.js"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_RUNTIME_EVENT_TOPOLOGY");
  assert.equal(report.counts.durableEventPipelines, 2);
  assert.equal(report.counts.workerFactories, 4);
  assert.equal(report.counts.workersWithStartupInvocation, 3);
  assert.equal(report.counts.workersWithoutStartupInvocation, 1);
  assert.equal(report.counts.workersWithShutdownInvocation, 3);
  assert.equal(report.counts.workersWithoutShutdownInvocation, 1);

  const email = report.pipelines.find(pipeline => pipeline.id === "transactional-email");
  assert.equal(email.graph.acyclic, true);
  assert.ok(email.edges.some(edge => edge.from === "OutboxJob" && edge.to === "OutboxWorker"));

  const webhook = report.pipelines.find(pipeline => pipeline.id === "integration-shipment-webhooks");
  assert.equal(webhook.graph.acyclic, true);
  assert.ok(webhook.edges.some(edge => edge.from === "IntegrationShipmentEvent" && edge.to === "IntegrationWebhookDelivery"));

  const dormant = report.workers.find(worker => worker.id === "driver-eligibility-alert");
  assert.equal(dormant.startupInvocation, false);
  assert.equal(dormant.shutdownInvocation, false);
});
