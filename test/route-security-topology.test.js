import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("route security topology carries app mounts and router middleware into endpoint records", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-route-security-topology.js"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_ROUTE_SECURITY_TOPOLOGY");
  assert.ok(report.counts.routerMounts >= 40);
  assert.ok(report.counts.endpointRegistrations > 100);

  const login = report.endpoints.find(endpoint => endpoint.method === "POST" && endpoint.fullPath === "/api/v1/auth/login");
  assert.ok(login);
  assert.equal(login.signals.csrfOrTrustedBrowser, true);
  assert.equal(login.signals.rateLimiting, true);
  assert.equal(login.signals.requestValidation, true);

  const paymentWebhook = report.endpoints.find(endpoint => endpoint.method === "POST" && endpoint.fullPath === "/api/v1/payments/webhook/paystack");
  assert.ok(paymentWebhook);
  assert.equal(paymentWebhook.signals.webhookSignature, true);

  const parcel = report.endpoints.find(endpoint => endpoint.fullPath.startsWith("/api/v1/parcel-bookings"));
  assert.ok(parcel);
  assert.equal(parcel.signals.authentication, true);

  const integrationShipment = report.endpoints.find(endpoint => endpoint.fullPath === "/api/v1/integrations/shipments");
  assert.ok(integrationShipment);
  assert.equal(integrationShipment.signals.authentication, true);
  assert.equal(integrationShipment.signals.authorization, true);
  assert.equal(integrationShipment.signals.requestValidation, true);
});
