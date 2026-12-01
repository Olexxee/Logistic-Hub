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
  assert.ok(report.counts.nestedRouterMounts >= 5);
  assert.equal(report.counts.routeFilesNotMounted, 1);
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

  const customerAddresses = report.endpoints.find(endpoint => endpoint.method === "POST" && endpoint.fullPath === "/api/v1/customer/addresses/");
  assert.ok(customerAddresses);
  assert.equal(customerAddresses.signals.authentication, true);
  assert.equal(customerAddresses.signals.authorization, true);
  assert.equal(customerAddresses.signals.requestValidation, true);

  const sessionRevoke = report.endpoints.find(endpoint => endpoint.method === "POST" && endpoint.fullPath === "/api/v1/auth/sessions/revoke");
  assert.ok(sessionRevoke);
  assert.equal(sessionRevoke.signals.credentialProof, true);
  assert.ok(!sessionRevoke.reviewCandidates.includes("REVIEW_AUTHENTICATION_SIGNAL"));

  const driverAdmin = report.endpoints.find(endpoint => endpoint.method === "GET" && endpoint.fullPath === "/api/v1/drivers/admin/drivers");
  assert.ok(driverAdmin);
  assert.equal(driverAdmin.signals.authentication, true);
  assert.equal(driverAdmin.signals.authorization, true);

  const nestedSettlement = report.endpoints.find(endpoint => endpoint.sourceFile === "src/modules/partner-pricing/manual-operational-settlements.admin.routes.js");
  assert.ok(nestedSettlement);
  assert.equal(nestedSettlement.signals.authentication, true);
  assert.equal(nestedSettlement.signals.authorization, true);

  const partnerAdmin = report.endpoints.find(endpoint => endpoint.method === "GET" && endpoint.fullPath === "/api/v1/admin/transport-partners");
  assert.ok(partnerAdmin);
  assert.equal(partnerAdmin.signals.authentication, true);
  assert.equal(partnerAdmin.signals.authorization, true);

  const platformPricing = report.endpoints.find(endpoint => endpoint.method === "GET" && endpoint.fullPath === "/api/v1/admin/platform-route-pricing/rates");
  assert.ok(platformPricing);
  assert.equal(platformPricing.signals.authentication, true);
  assert.equal(platformPricing.signals.authorization, true);
  assert.equal(platformPricing.signals.controllerValidationEvidence, true);

  const geographyUpdate = report.endpoints.find(endpoint => endpoint.method === "PATCH" && endpoint.fullPath === "/api/v1/geography/admin/countries/:id");
  assert.ok(geographyUpdate);
  assert.equal(geographyUpdate.signals.controllerValidationEvidence, true);

  const integrationShipment = report.endpoints.find(endpoint => endpoint.fullPath === "/api/v1/integrations/shipments");
  assert.ok(integrationShipment);
  assert.equal(integrationShipment.signals.authentication, true);
  assert.equal(integrationShipment.signals.authorization, true);
  assert.equal(integrationShipment.signals.requestValidation, true);
});
