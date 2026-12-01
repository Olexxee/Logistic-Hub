import { readFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDeploymentTopology } from "./lib/cross-system-deployment-topology.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function argument(name, fallback) {
  return process.argv.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3) ?? fallback;
}
async function readOptional(file) {
  try { return await readFile(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function frontend(root, commit) {
  if (!root || !fs.existsSync(root)) return null;
  const [packageText, vercelText, ciWorkflow, apiClientSource, apiProxyFunctionSource] = await Promise.all([
    readOptional(path.join(root, "package.json")),
    readOptional(path.join(root, "vercel.json")),
    readOptional(path.join(root, ".github/workflows/ci.yml")),
    readOptional(path.join(root, "src/services/api-client.ts")).then(async value => value ?? await readOptional(path.join(root, "src/shared/api/client.ts"))),
    readOptional(path.join(root, "api/v1/[...path].js")),
  ]);
  return {
    commit,
    packageJson: packageText ? JSON.parse(packageText) : null,
    vercelConfig: vercelText ? JSON.parse(vercelText) : null,
    ciWorkflow,
    apiClientSource,
    apiProxyFunctionSource,
  };
}
try {
  const [packageText, serverSource, systemTopology, applicationTopologyWorkflow, prismaWorkflow, neonMigrationWorkflow, circleCi, operational, customer] = await Promise.all([
    readFile(path.join(ROOT, "package.json"), "utf8"),
    readFile(path.join(ROOT, "src/server.js"), "utf8"),
    readFile(path.join(ROOT, "docs/engineering/system-topology.md"), "utf8"),
    readOptional(path.join(ROOT, ".github/workflows/application-topology.yml")),
    readOptional(path.join(ROOT, ".github/workflows/validate-prisma.yml")),
    readOptional(path.join(ROOT, ".github/workflows/production-neon-migration.yml")),
    readOptional(path.join(ROOT, ".circleci/config.yml")),
    frontend(argument("operational-root", null), process.env.OPERATIONAL_FRONTEND_SHA ?? null),
    frontend(argument("customer-root", null), process.env.CUSTOMER_FRONTEND_SHA ?? null),
  ]);
  const renderMatch = systemTopology.match(/https:\/\/[A-Za-z0-9.-]+\.onrender\.com/);
  const renderUrl = renderMatch?.[0] ?? null;
  const renderManifestPresent = fs.existsSync(path.join(ROOT, "render.yaml"));
  const report = analyzeDeploymentTopology({
    backend: {
      packageJson: JSON.parse(packageText),
      serverSource,
      systemTopology,
      applicationTopologyWorkflow,
      prismaWorkflow,
      neonMigrationWorkflow,
      circleCi,
      renderUrl,
      renderManifestPresent,
    },
    operational,
    customer,
    versions: { backend: process.env.BACKEND_COMMIT_SHA ?? null },
  });
  const format = argument("format", "json");
  if (format === "summary") {
    process.stdout.write([
      "Repositories: " + report.counts.repositories,
      "Runtime services/apps: " + report.counts.runtimeServices,
      "Databases: " + report.counts.databases,
      "CI workflows: " + report.counts.ciWorkflows,
      "Embedded worker runtimes: " + report.counts.embeddedWorkerRuntimes,
      "Dependency edges: " + report.counts.dependencyEdges,
      "Deployment dependency graph acyclic: " + report.counts.deploymentGraphAcyclic,
      "Review findings: " + report.counts.findings,
      ...report.findings.map(item => item.code + " [" + item.severity + "] " + (item.repository ?? "")),
    ].join("\n") + "\n");
  } else if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    throw new Error("Unsupported output format: " + format);
  }
} catch (error) {
  console.error("Cross-system deployment topology failed:", error.message);
  process.exitCode = 1;
}
