import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectedGraph, topologicalSort } from "../src/shared/architecture/dependency-graph.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = await readFile(path.join(ROOT, "prisma/schema.prisma"), "utf8");
const modelBlocks = [...schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)];
const modelNames = modelBlocks.map(match => match[1]);
const modelSet = new Set(modelNames);
const relations = [];
const unresolvedRelations = [];

for (const block of modelBlocks) {
  const modelName = block[1];
  for (const line of block[2].split("\n")) {
    const match = line.match(/^\s*(\w+)\s+([A-Z]\w+)(?:\[\]|\?)?\s+@relation\((.*)\)\s*$/);
    if (!match) continue;
    const [, field, targetModel, args] = match;
    const fields = args.match(/fields:\s*\[([^\]]+)\]/)?.[1]
      ?.split(",").map(value => value.trim()).filter(Boolean) ?? [];
    const references = args.match(/references:\s*\[([^\]]+)\]/)?.[1]
      ?.split(",").map(value => value.trim()).filter(Boolean) ?? [];
    if (!fields.length || !references.length) continue;
    if (!modelSet.has(targetModel)) {
      unresolvedRelations.push({ model: modelName, field, targetModel });
      continue;
    }
    relations.push({
      from: targetModel,
      to: modelName,
      relationField: field,
      fields,
      references,
      relationName: args.match(/^\s*["']([^"']+)["']/)?.[1] ?? null,
    });
  }
}

const graph = buildDirectedGraph({
  nodes: modelNames.map(id => ({ id })),
  edges: relations.map(({ from, to }) => ({ from, to })),
});
const ordering = topologicalSort(graph);
const report = {
  reportType: "LOGISTIC_HUB_PRISMA_RELATIONAL_TOPOLOGY",
  schemaVersion: 1,
  source: "prisma/schema.prisma",
  edgeSemantics: "Referenced parent model -> model containing the foreign key; prerequisites before dependants.",
  counts: {
    models: modelNames.length,
    foreignKeyRelations: relations.length,
    uniqueModelDependencies: graph.edges.length,
    unresolvedRelationTargets: unresolvedRelations.length,
    selfRelations: relations.filter(relation => relation.from === relation.to).length,
  },
  modelGraph: { ...ordering, nodes: graph.nodes, edges: graph.edges },
  relations,
  unresolvedRelations,
  limitations: [
    "This models Prisma relation fields with explicit fields/references as relational dependencies.",
    "It does not establish module ownership, transaction boundaries, cascade safety, data volume, query frequency or lifecycle ordering.",
    "Prisma back-reference fields without local foreign-key fields are not duplicated as separate dependencies.",
    "A cycle in the model dependency graph can be valid relational design and must be interpreted with schema constraints and transaction behavior.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    `Prisma models: ${report.counts.models}`,
    `Foreign-key relations: ${report.counts.foreignKeyRelations}`,
    `Unique model dependencies: ${report.counts.uniqueModelDependencies}`,
    `Self-relations: ${report.counts.selfRelations}`,
    `Unresolved relation targets: ${report.counts.unresolvedRelationTargets}`,
    `Model dependency graph acyclic: ${ordering.acyclic}`,
    `Strongly connected components: ${ordering.cycles.length}`,
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
