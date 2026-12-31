import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modulesRoot = join(repositoryRoot, "src", "modules");

const inventoriedAdminRouteFiles = [
  "src/modules/admin-users/admin-users.routes.js",
  "src/modules/assignments/assignments.routes.js",
  "src/modules/audit/audit.routes.js",
  "src/modules/custody/custody.routes.js",
  "src/modules/customer-transport-partners/customer-transport-partners.routes.js",
  "src/modules/delivery-legs/delivery-leg-dispatch.routes.js",
  "src/modules/execution-readiness/execution-readiness.routes.js",
  "src/modules/discovery/discovery.routes.js",
  "src/modules/drivers/driver-documents.routes.js",
  "src/modules/drivers/drivers.admin.routes.js",
  "src/modules/drivers/drivers.capabilities.routes.js",
  "src/modules/drivers/drivers.routes.js",
  "src/modules/finance/finance.routes.js",
  "src/modules/geographic-corridors/geographic-corridors.admin.routes.js",
  "src/modules/geography/geography.admin.routes.js",
  "src/modules/geography/service-zones.routes.js",
  "src/modules/hub-additional-operation-charges/hub-additional-operation-charges.routes.js",
  "src/modules/hub-applications/hub-applications.routes.js",
  "src/modules/hub-points/hub-points.routes.js",
  "src/modules/partner-pricing/hub-service-tariffs.admin.routes.js",
  "src/modules/integrations/integrations-admin.routes.js",
  "src/modules/operational-cases/operational-cases.routes.js",
  "src/modules/operations-control/operations-control.routes.js",
  "src/modules/partner-execution/partner-execution.routes.js",
  "src/modules/partner-pricing/partner-pricing.admin.routes.js",
  "src/modules/partner-pricing/pricing-rule-admin.routes.js",
  "src/modules/partner-pricing/parcel-commercial-readiness.routes.js",
  "src/modules/partner-pricing/partner-pricing.routes.js",
  "src/modules/partner-settlement/partner-settlement.routes.js",
  "src/modules/payments/financial.routes.js",
  "src/modules/platform-operational-pricing/platform-driver-payout.routes.js",
  "src/modules/platform-operational-pricing/platform-operational-tariff.routes.js",
  "src/modules/platform-route-pricing/platform-route-pricing.routes.js",
  "src/modules/support/support.routes.js",
].sort();

function collectRouteFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) return collectRouteFiles(absolutePath);
    return entry.isFile() && entry.name.endsWith(".routes.js") ? [absolutePath] : [];
  });
}

function declaresAdministrativeAccess(source) {
  const hasAdminPath = /["'`]\/admin(?:\/|["'`])/.test(source);
  const hasAdminRole = /(?:requireRole|roleMiddleware)\s*\(\s*["'`]ADMIN["'`]|adminMiddleware\s*=\s*requireRole\s*\(\s*["'`]ADMIN["'`]/.test(source);
  return hasAdminPath || hasAdminRole;
}

test("all route modules declaring administrative access are represented in the permission inventory", () => {
  const discovered = collectRouteFiles(modulesRoot)
    .filter((absolutePath) => declaresAdministrativeAccess(readFileSync(absolutePath, "utf8")))
    .map((absolutePath) => relative(repositoryRoot, absolutePath).replaceAll("\\", "/"))
    .sort();

  assert.deepEqual(discovered, inventoriedAdminRouteFiles);
});

test("every inventoried administrative route module declares authentication and a role guard", () => {
  for (const path of inventoriedAdminRouteFiles) {
    const source = readFileSync(join(repositoryRoot, path), "utf8");
    assert.match(source, /requireAuth|authMiddleware/, `${path} must declare an authentication guard`);
    assert.match(source, /requireRole|roleMiddleware|adminMiddleware|requireAdmin/, `${path} must declare a role guard`);
  }
});
