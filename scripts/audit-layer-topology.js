import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_ROOTS = ["src", "seed", "scripts"].map(directory => path.join(ROOT, directory));
const IMPORT_PATTERN = /(?:^|\n)\s*(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+(?:[\s\S]*?\s+from\s+))["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/gm;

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

function relativePath(file) {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

function resolveLocalImport(importer, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = [base, base + ".js", path.join(base, "index.js")];
  return candidates.find(candidate => existsSync(candidate) && path.extname(candidate) === ".js") ?? false;
}

function moduleFor(file) {
  const parts = file.split("/");
  if (parts[0] === "src" && parts[1] === "modules" && parts[2]) return parts[2];
  if (parts[0] === "src" && parts[1] === "shared" && parts[2]) return "shared/" + parts[2];
  if (parts[0] === "src" && parts[1]) return "platform/" + parts[1];
  return parts[0];
}

function layerFor(file) {
  if (/\.repository\.js$|\.repo\.js$/.test(file)) return "REPOSITORY";
  if (file.includes("/shared/jobs/") || /worker/i.test(file)) return "WORKER";
  if (/\.middleware\.js$/.test(file)) return "MIDDLEWARE";
  if (/\.routes\.js$|\.route\.js$/.test(file)) return "ROUTE";
  if (/\.controller\.js$/.test(file)) return "CONTROLLER";
  if (/\.validators\.js$|\.validator\.js$|\.schemas\.js$/.test(file)) return "VALIDATOR";
  if (/\.service\.js$/.test(file)) return "SERVICE";
  if (file.startsWith("src/shared/")) return "SHARED";
  if (file.startsWith("seed/")) return "SEED";
  if (file.startsWith("scripts/")) return "TOOLING";
  return "OTHER";
}

const files = (await Promise.all(SOURCE_ROOTS.map(walk))).flat().sort((a, b) => a.localeCompare(b));
const fileSet = new Set(files.map(relativePath));
const importEdges = [];
const unresolvedImports = [];

for (const importer of files) {
  const source = await readFile(importer, "utf8");
  IMPORT_PATTERN.lastIndex = 0;
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2];
    const resolved = resolveLocalImport(importer, specifier);
    if (resolved === null) continue;
    if (resolved === false) {
      unresolvedImports.push({ importer: relativePath(importer), specifier });
      continue;
    }
    const dependency = relativePath(resolved);
    if (!fileSet.has(dependency)) {
      unresolvedImports.push({ importer: relativePath(importer), specifier, resolved: dependency });
      continue;
    }
    importEdges.push({
      dependency,
      consumer: relativePath(importer),
      dependencyLayer: layerFor(dependency),
      consumerLayer: layerFor(relativePath(importer)),
      dependencyModule: moduleFor(dependency),
      consumerModule: moduleFor(relativePath(importer)),
    });
  }
}

const pairCounts = new Map();
const violationGroups = new Map();
const crossModuleServiceEdges = [];
const crossModuleRepositoryEdges = [];

function addViolation(code, edge) {
  const items = violationGroups.get(code) ?? [];
  items.push(edge);
  violationGroups.set(code, items);
}

for (const edge of importEdges) {
  const pair = edge.dependencyLayer + " -> " + edge.consumerLayer;
  pairCounts.set(pair, (pairCounts.get(pair) ?? 0) + 1);

  if (edge.consumerLayer === "ROUTE" && edge.dependencyLayer === "REPOSITORY") addViolation("ROUTE_IMPORTS_REPOSITORY", edge);
  if (edge.consumerLayer === "CONTROLLER" && edge.dependencyLayer === "REPOSITORY") addViolation("CONTROLLER_IMPORTS_REPOSITORY", edge);
  if (edge.consumerLayer === "SERVICE" && ["ROUTE", "CONTROLLER"].includes(edge.dependencyLayer)) addViolation("SERVICE_IMPORTS_PRESENTATION_LAYER", edge);
  if (edge.consumerLayer === "REPOSITORY" && ["ROUTE", "CONTROLLER", "SERVICE"].includes(edge.dependencyLayer)) addViolation("REPOSITORY_IMPORTS_UPSTACK_LAYER", edge);
  if (edge.consumerLayer === "VALIDATOR" && ["SERVICE", "REPOSITORY"].includes(edge.dependencyLayer)) addViolation("VALIDATOR_IMPORTS_BUSINESS_OR_DATA_LAYER", edge);
  if (edge.consumerLayer === "ROUTE" && edge.dependencyLayer === "SERVICE") addViolation("ROUTE_IMPORTS_SERVICE_DIRECTLY", edge);

  if (edge.dependencyLayer === "SERVICE" && edge.consumerLayer === "SERVICE" && edge.dependencyModule !== edge.consumerModule) {
    crossModuleServiceEdges.push(edge);
  }
  if (edge.dependencyLayer === "REPOSITORY" && edge.consumerLayer === "REPOSITORY" && edge.dependencyModule !== edge.consumerModule) {
    crossModuleRepositoryEdges.push(edge);
  }
}

const layerDependencyCounts = [...pairCounts].map(([pair, count]) => ({ pair, count }))
  .sort((a, b) => a.pair.localeCompare(b.pair));
const violations = [...violationGroups].map(([code, edges]) => ({
  code,
  count: edges.length,
  examples: edges.slice(0, 100),
})).sort((a, b) => a.code.localeCompare(b.code));

const report = {
  reportType: "LOGISTIC_HUB_LAYER_DEPENDENCY_TOPOLOGY",
  schemaVersion: 1,
  source: "Static local JavaScript imports across src/, seed/ and scripts/",
  edgeSemantics: "dependency -> consumer; layer classification is filename/path heuristic",
  counts: {
    sourceFiles: files.length,
    localImportEdges: importEdges.length,
    unresolvedRelativeImports: unresolvedImports.length,
    layerDependencyPairs: layerDependencyCounts.length,
    crossModuleServiceDependencies: crossModuleServiceEdges.length,
    crossModuleRepositoryDependencies: crossModuleRepositoryEdges.length,
    violationCategories: violations.length,
    candidateLayerViolations: violations.reduce((total, item) => total + item.count, 0),
  },
  layerDependencyCounts,
  candidateViolations: violations,
  crossModuleServiceDependencies: crossModuleServiceEdges,
  crossModuleRepositoryDependencies: crossModuleRepositoryEdges,
  unresolvedImports,
  importEdges,
  interpretation: [
    "Layer classification is heuristic and based on file naming/location; confirm ambiguous files manually.",
    "A candidate violation is an import-boundary signal, not proof of runtime behavior or a mandate to refactor.",
    "Route files that import services directly may contain inline handlers or use a route-as-controller convention; review before enforcing a controller-only pattern.",
    "Cross-module service dependencies can be valid orchestration; distinguish stable application-service contracts from accidental coupling.",
    "This report does not detect direct Prisma access hidden behind helpers or determine database model write ownership.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Source files: " + report.counts.sourceFiles,
    "Local import edges: " + report.counts.localImportEdges,
    "Unresolved relative imports: " + report.counts.unresolvedRelativeImports,
    "Cross-module service dependencies: " + report.counts.crossModuleServiceDependencies,
    "Cross-module repository dependencies: " + report.counts.crossModuleRepositoryDependencies,
    "Candidate layer violations: " + report.counts.candidateLayerViolations,
    ...violations.map(item => item.code + ": " + item.count),
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
