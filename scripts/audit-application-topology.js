import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectedGraph, topologicalSort } from "../src/shared/architecture/dependency-graph.js";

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

function relativeSourcePath(absolutePath) {
  return path.relative(ROOT, absolutePath).split(path.sep).join("/");
}

function resolveLocalImport(importer, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = [base, `${base}.js`, path.join(base, "index.js")];
  return candidates.find(candidate => existsSync(candidate) && path.extname(candidate) === ".js") ?? false;
}

function architectureGroup(sourcePath) {
  const parts = sourcePath.split("/");
  if (parts[0] === "scripts") return "tooling:scripts";
  if (parts[0] === "seed") return "platform:seed";
  if (parts[1] === "modules" && parts[2]) return `module:${parts[2]}`;
  if (parts[1] === "shared" && parts[2]) return `shared:${parts[2]}`;
  if (parts[1] === "app.js" || parts[1] === "server.js") return "application";
  if (parts[1]) return `platform:${parts[1].replace(/\.js$/, "")}`;
  return "application";
}

function toDot(graph, title) {
  const lines = [`digraph "${title}" {`, "  rankdir=LR;", "  node [shape=box];"];
  for (const node of graph.nodes) lines.push(`  "${node.id.replaceAll('"', '\\"')}";`);
  for (const edge of graph.edges) lines.push(`  "${edge.from.replaceAll('"', '\\"')}" -> "${edge.to.replaceAll('"', '\\"')}";`);
  lines.push("}");
  return lines.join("\n");
}

const files = (await Promise.all(SOURCE_ROOTS.map(walk))).flat().sort((a, b) => a.localeCompare(b));
const fileNodes = files.map(file => ({ id: relativeSourcePath(file) }));
const fileEdges = [];
const unresolvedImports = [];

for (const importer of files) {
  const source = await readFile(importer, "utf8");
  IMPORT_PATTERN.lastIndex = 0;
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2];
    const resolved = resolveLocalImport(importer, specifier);
    if (resolved === null) continue;
    if (resolved === false) {
      unresolvedImports.push({ importer: relativeSourcePath(importer), specifier });
      continue;
    }
    fileEdges.push({ from: relativeSourcePath(resolved), to: relativeSourcePath(importer) });
  }
}

const fileGraph = buildDirectedGraph({ nodes: fileNodes, edges: fileEdges });
const fileOrder = topologicalSort(fileGraph);
const groupedNodes = new Map();
const groupedEdges = new Map();
for (const node of fileGraph.nodes) {
  const group = architectureGroup(node.id);
  groupedNodes.set(group, { id: group });
}
for (const edge of fileGraph.edges) {
  const from = architectureGroup(edge.from);
  const to = architectureGroup(edge.to);
  if (from !== to) groupedEdges.set(`${from}\u0000${to}`, { from, to });
}
const moduleGraph = buildDirectedGraph({
  nodes: [...groupedNodes.values()],
  edges: [...groupedEdges.values()],
});
const moduleOrder = topologicalSort(moduleGraph);

const report = {
  reportType: "LOGISTIC_HUB_APPLICATION_TOPOLOGY",
  schemaVersion: 1,
  source: "static local JavaScript ESM import/export analysis under src/, seed/ and scripts/",
  semantics: "Edges point from imported dependency to importing consumer.",
  counts: {
    sourceFiles: fileGraph.nodes.length,
    fileDependencies: fileGraph.edges.length,
    architectureGroups: moduleGraph.nodes.length,
    crossGroupDependencies: moduleGraph.edges.length,
    unresolvedRelativeImports: unresolvedImports.length,
  },
  fileGraph: { ...fileOrder, edges: fileGraph.edges },
  architectureGraph: {
    topologicalOrder: moduleOrder.order,
    blockedGroups: moduleOrder.blockedNodes,
    stronglyConnectedGroups: moduleOrder.cycles,
    nodes: moduleGraph.nodes,
    edges: moduleGraph.edges,
  },
  unresolvedImports: unresolvedImports.sort((a, b) => a.importer.localeCompare(b.importer) || a.specifier.localeCompare(b.specifier)),
  entrypoints: ["src/server.js", "src/app.js"],
  limitations: [
    "Static import topology does not infer runtime calls, dependency injection, database relations, queues, events, HTTP integrations or business prerequisites.",
    "Computed/dynamic imports and non-JavaScript resources are not represented. Tests are excluded from the production source graph.",
    "An acyclic import graph does not prove correct business workflow ordering or safe runtime behavior.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "dot") {
  process.stdout.write(`// File dependency graph\n${toDot(fileGraph, "Logistic Hub source dependencies")}\n\n// Architecture group graph\n${toDot(moduleGraph, "Logistic Hub architecture groups")}\n`);
} else if (format === "summary") {
  process.stdout.write([
    `Source files: ${report.counts.sourceFiles}`,
    `Local dependencies: ${report.counts.fileDependencies}`,
    `Architecture groups: ${report.counts.architectureGroups}`,
    `Cross-group dependencies: ${report.counts.crossGroupDependencies}`,
    `Unresolved relative imports: ${report.counts.unresolvedRelativeImports}`,
    `File graph acyclic: ${fileOrder.acyclic}`,
    `File-level import graph acyclic: ${fileOrder.acyclic}`,
    `File-level import cycles: ${fileOrder.cycles.length}`,
    `Mutually coupled architecture groups: ${moduleOrder.cycles.length}`,
    `Groups in mutual-coupling components: ${moduleOrder.cycles.reduce((total, component) => total + component.length, 0)}`,
  ].join("\n") + "\n");
} else if (format === "json") {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  throw new Error(`Unsupported output format: ${format}`);
}
