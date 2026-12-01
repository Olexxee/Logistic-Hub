import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDeploymentTopology } from "../scripts/lib/cross-system-deployment-topology.js";

const backend = {
  packageJson: { name: "logistic-hub-api" },
  serverSource: 'import { createOutboxWorker } from "./worker.js"; mode: "embedded";',
  systemTopology: "Backend deployed on Render. Primary database Neon PostgreSQL.",
  renderUrl: "https://logistic-hub-w4ma.onrender.com",
  renderManifestPresent: false,
  applicationTopologyWorkflow: "name: topology",
  prismaWorkflow: "name: prisma",
  neonMigrationWorkflow: "NEON_STAGING_DATABASE_URL",
  circleCi: null,
};
const operational = {
  commit: "ops-sha",
  vercelConfig: { rewrites: [{ source: "/(.*)", destination: "/index.html" }] },
  apiClientSource: 'const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api/v1").replace(/\\/$/, "");',
  apiProxyFunctionSource: 'const API_ORIGIN = process.env.LOGISTIC_HUB_API_ORIGIN; const upstreamUrl = new URL("/api/v1", API_ORIGIN); await fetch(upstreamUrl);',
  ciWorkflow: "npm run build",
};
const customer = {
  commit: "customer-sha",
  vercelConfig: { rewrites: [{ source: "/api/v1/:path*", destination: "https://logistic-hub-w4ma.onrender.com/api/v1/:path*" }] },
  apiClientSource: 'const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "/api/v1").replace(/\\/$/, "");',
  ciWorkflow: "npm run build",
};

test("builds provider-before-consumer deployment graph across three repositories", () => {
  const report = analyzeDeploymentTopology({ backend, operational, customer, versions: { backend: "backend-sha" } });
  assert.equal(report.reportType, "LOGISTIC_HUB_CROSS_SYSTEM_DEPLOYMENT_TOPOLOGY");
  assert.equal(report.counts.repositories, 3);
  assert.equal(report.counts.databases, 1);
  assert.equal(report.counts.embeddedWorkerRuntimes, 1);
  assert.equal(report.graph.acyclic, true);
  assert.ok(report.graph.edges.some(edge => edge.type === "frontend-api-proxy-target" && edge.to === "runtime:vercel:logistichub"));
  assert.equal(report.counts.serverlessApiProxies, 1);
  assert.ok(report.graph.nodes.some(node => node.id === "runtime:vercel-function:logistic-frontend:api-v1-proxy"));
  assert.ok(report.graph.edges.some(edge => edge.type === "frontend-api-proxy-target" && edge.to === "runtime:vercel:logistic-frontend"));
  assert.ok(!report.findings.some(item => item.code === "RELATIVE_API_BASE_WITHOUT_REPOSITORY_MANAGED_API_REWRITE" && item.repository === "Olexxee/logistic-frontend"));
  assert.ok(report.findings.some(item => item.code === "BACKEND_RENDER_DEPLOYMENT_NOT_DECLARED_IN_REPOSITORY"));
});

test("flags a relative API base when neither rewrite nor serverless proxy exists", () => {
  const report = analyzeDeploymentTopology({
    backend,
    operational: { ...operational, apiProxyFunctionSource: null },
    customer,
  });
  assert.ok(report.findings.some(item =>
    item.code === "RELATIVE_API_BASE_WITHOUT_REPOSITORY_MANAGED_API_REWRITE"
    && item.repository === "Olexxee/logistic-frontend"
  ));
});

test("does not claim frontend deployments exist when frontend configuration is unavailable", () => {
  const report = analyzeDeploymentTopology({ backend });
  assert.equal(report.counts.repositories, 1);
  assert.ok(report.findings.some(item => item.code === "FRONTEND_DEPLOYMENT_EVIDENCE_UNAVAILABLE"));
});

test("rejects missing backend evidence", () => {
  assert.throws(() => analyzeDeploymentTopology({ backend: {} }), /Backend package/);
});
