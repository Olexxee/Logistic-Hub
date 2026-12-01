import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeCrossSystemLifecycle } from "./lib/cross-system-lifecycle-topology.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function argument(name, fallback) {
  return process.argv.find(value => value.startsWith("--" + name + "="))?.slice(name.length + 3) ?? fallback;
}
async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(absolute);
  }
  return files;
}
const relative = file => path.relative(ROOT, file).split(path.sep).join("/");
async function loadSources() {
  const [sourceFiles, testFiles] = await Promise.all([
    walk(path.join(ROOT, "src")),
    walk(path.join(ROOT, "test")),
  ]);
  const files = [];
  for (const file of sourceFiles) files.push({ path: relative(file), layer: "source", content: await readFile(file, "utf8") });
  for (const file of testFiles) files.push({ path: relative(file), layer: "test", content: await readFile(file, "utf8") });
  return files;
}
try {
  const workflow = JSON.parse(await readFile(path.resolve(ROOT, argument("workflow", "topology-artifacts/workflow-state-machines.json")), "utf8"));
  const schema = await readFile(path.resolve(ROOT, argument("schema", "prisma/schema.prisma")), "utf8");
  const files = await loadSources();
  let authorization = null;
  const authorizationPath = argument("authorization", null);
  if (authorizationPath) authorization = JSON.parse(await readFile(path.resolve(ROOT, authorizationPath), "utf8"));
  const report = analyzeCrossSystemLifecycle({
    workflow, schema, files, authorization,
    versions: { backend: process.env.BACKEND_COMMIT_SHA ?? null },
  });
  const format = argument("format", "json");
  if (format === "summary") {
    process.stdout.write([
      "Modeled lifecycles: " + report.counts.modeledLifecycles,
      "Documented states: " + report.counts.documentedStates,
      "Persisted states missing from Prisma enums: " + report.counts.persistedStatesMissingFromPrismaEnum,
      "States without source references: " + report.counts.statesWithoutSourceReferences,
      "States without test references: " + report.counts.statesWithoutTestReferences,
      "Documented transitions: " + report.counts.documentedTransitions,
      "Exact source status writes matching documented transitions: " + report.counts.transitionsWithExactSourceStatusWrites,
      "Dynamic source status writes matching documented transitions: " + report.counts.transitionsWithDynamicSourceStatusWrites,
      "Direct Prisma status-write sites: " + report.counts.sourceStatusWriteSites,
      "Transitions with source and test co-occurrence (not proof): " + report.counts.transitionsWithSourceAndTestCooccurrence,
      "Transitions with no source/test co-occurrence: " + report.counts.transitionsWithNoCooccurrence,
      "Unmodeled Prisma status/state enums: " + report.counts.unmodeledStatusEnums,
      "Model fields attached to unmodeled status/state enums: " + report.counts.unmodeledStatusEnumModelFields,
      "Source status writes attached to unmodeled enums: " + report.counts.unmodeledStatusEnumSourceWriteSites,
      "Source-observed status transitions in unmodeled enums: " + report.counts.unmodeledStatusEnumObservedTransitions,
      "Cyclic status components in unmodeled enums: " + report.counts.unmodeledStatusEnumCycleComponents,
      "Initial status writes in unmodeled enums: " + report.counts.unmodeledStatusEnumInitialStateWrites,
      "Unresolved/dynamic status writes in unmodeled enums: " + report.counts.unmodeledStatusEnumUnresolvedWrites,
      "Frontend/backend lifecycle links: " + report.counts.frontendBackendLifecycleLinks,
    ].join("\n") + "\n");
  } else if (format === "json") {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    throw new Error("Unsupported output format: " + format);
  }
} catch (error) {
  console.error("Cross-system lifecycle topology failed:", error.message);
  process.exitCode = 1;
}
