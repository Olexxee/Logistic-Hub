import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("external integration topology inventories providers without exposing secrets", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-integration-topology.js"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_EXTERNAL_INTEGRATION_TOPOLOGY");
  assert.equal(report.counts.providers, 7);
  assert.equal(report.counts.missingProviderSchemaKeys, 0);
  assert.equal(report.environmentContract.sensitiveValuesExcluded, true);

  const ids = report.providers.map(provider => provider.id);
  for (const id of ["postgresql", "google-maps", "resend", "paystack", "cloudinary", "firebase-storage", "partner-webhooks"]) {
    assert.ok(ids.includes(id), "missing provider: " + id);
  }

  const paystack = report.providers.find(provider => provider.id === "paystack");
  assert.ok(paystack.endpointHosts.includes("api.paystack.co"));
  assert.ok(paystack.inboundWebhookRoutes.some(route => route.path.includes("webhook")));
  const maps = report.providers.find(provider => provider.id === "google-maps");
  assert.ok(maps.endpointHosts.includes("places.googleapis.com"));
  const partner = report.providers.find(provider => provider.id === "partner-webhooks");
  assert.equal(partner.dynamicDestinations[0], undefined);
  assert.ok(report.dynamicDestinations.some(item => item.provider === "partner-webhooks"));
  assert.ok(!output.includes("PAYSTACK_SECRET_KEY="));
  assert.ok(!output.includes("DATABASE_URL="));
});
