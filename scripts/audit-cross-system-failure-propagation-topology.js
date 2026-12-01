import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeFailurePropagation } from "./lib/cross-system-failure-propagation-topology.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function argument(name, fallback) {
  return process.argv.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3) ?? fallback;
}
async function jsonFile(file) {
  return JSON.parse(await readFile(path.resolve(ROOT, file), "utf8"));
}
try {
  const report = analyzeFailurePropagation({
    runtime: await jsonFile(argument("runtime", "topology-artifacts/runtime-composition.json")),
    integrations: await jsonFile(argument("integrations", "topology-artifacts/external-integrations.json")),
    events: await jsonFile(argument("events", "topology-artifacts/runtime-events.json")),
    deployment: await jsonFile(argument("deployment", "topology-artifacts/cross-system-deployment.json")),
  });
  if (argument("format", "json") === "summary") {
    process.stdout.write([
      "Fault domains: " + report.counts.faultDomains,
      "Runtime components: " + report.counts.runtimeComponents,
      "Business capabilities: " + report.counts.businessCapabilities,
      "Propagation edges: " + report.counts.propagationEdges,
      "Failure scenarios: " + report.counts.failureScenarios,
      "Workers not confirmed started: " + report.counts.workersNotConfirmedStarted,
      "Feature-gated provider dependencies: " + report.counts.gatedProviderDependencies,
      "Failure graph acyclic: " + report.counts.graphAcyclic,
      "Review findings: " + report.counts.reviewFindings,
      ...report.findings.map(item => item.code + " [" + item.severity + "] " + (item.worker ?? "")),
    ].join("\n") + "\n");
  } else if (argument("format", "json") === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    throw new Error("Unsupported output format.");
  }
} catch (error) {
  console.error("Cross-system failure propagation topology failed:", error.message);
  process.exitCode = 1;
}
