import { buildModelOwnershipHotspots } from "./lib/model-ownership-hotspots.js";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_ROOTS = ["src", "seed"].map(directory => path.join(ROOT, directory));
const READ_METHODS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy", "findRaw", "aggregateRaw"]);
const WRITE_METHODS = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);
const METHODS = [...READ_METHODS, ...WRITE_METHODS].join("|");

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

function moduleFor(file) {
  const parts = file.split("/");
  if (parts[0] === "src" && parts[1] === "modules" && parts[2]) return parts[2];
  if (parts[0] === "src" && parts[1] === "shared" && parts[2]) return "shared/" + parts[2];
  if (parts[0] === "src" && parts[1]) return "platform/" + parts[1];
  return parts[0];
}

function layerFor(file) {
  if (/\.repository\.js$|\.repo\.js$/.test(file)) return "REPOSITORY";
  if (/\.routes\.js$|\.route\.js$/.test(file)) return "ROUTE";
  if (/\.controller\.js$/.test(file)) return "CONTROLLER";
  if (/worker/i.test(file) || file.includes("/shared/jobs/")) return "WORKER";
  if (/\.service\.js$/.test(file)) return "SERVICE";
  return "OTHER";
}

const schema = await readFile(path.join(ROOT, "prisma/schema.prisma"), "utf8");
const modelNames = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map(match => match[1]);
const files = (await Promise.all(SCAN_ROOTS.map(walk))).flat().sort((a, b) => a.localeCompare(b));
const usageMap = new Map();
const rawSqlFiles = [];
const transactionFiles = [];

for (const file of files) {
  const source = await readFile(file, "utf8");
  const filePath = relativePath(file);
  const module = moduleFor(filePath);
  const layer = layerFor(filePath);

  if (/\$(?:queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe)\b/.test(source)) {
    rawSqlFiles.push({ file: filePath, module, layer });
  }
  if (/\$transaction\s*\(/.test(source)) transactionFiles.push({ file: filePath, module, layer });

  for (const modelName of modelNames) {
    const delegate = modelName[0].toLowerCase() + modelName.slice(1);
    const pattern = new RegExp("\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*" + delegate + "\\s*\\.\\s*(" + METHODS + ")\\b", "g");
    const counts = new Map();
    for (const match of source.matchAll(pattern)) {
      const receiver = match[1];
      const method = match[2];
      const key = receiver + ":" + method;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      const separator = key.lastIndexOf(":");
      const receiver = key.slice(0, separator);
      const method = key.slice(separator + 1);
      const usageKey = modelName + "\u0000" + filePath + "\u0000" + receiver + "\u0000" + method;
      usageMap.set(usageKey, {
        model: modelName,
        delegate,
        file: filePath,
        module,
        layer,
        receiver,
        method,
        operation: READ_METHODS.has(method) ? "READ" : "WRITE",
        occurrences: count,
      });
    }
  }
}

const usages = [...usageMap.values()].sort((a, b) =>
  a.model.localeCompare(b.model) || a.file.localeCompare(b.file) ||
  a.method.localeCompare(b.method) || a.receiver.localeCompare(b.receiver));

const ownership = modelNames.map(model => {
  const modelUsages = usages.filter(usage => usage.model === model);
  const repositoryUsages = modelUsages.filter(usage => usage.layer === "REPOSITORY");
  const nonRepositoryUsages = modelUsages.filter(usage => usage.layer !== "REPOSITORY");
  const repositoryModules = [...new Set(repositoryUsages.map(usage => usage.module))].sort();
  const modulesFor = (layer, operation) => [...new Set(modelUsages
    .filter(usage => usage.layer === layer && (!operation || usage.operation === operation))
    .map(usage => usage.module))].sort();
  const allModules = [...new Set(modelUsages.map(usage => usage.module))].sort();
  const readModules = [...new Set(modelUsages.filter(usage => usage.operation === "READ").map(usage => usage.module))].sort();
  const writeModules = [...new Set(modelUsages.filter(usage => usage.operation === "WRITE").map(usage => usage.module))].sort();
  const repositoryReadModules = [...new Set(repositoryUsages.filter(usage => usage.operation === "READ").map(usage => usage.module))].sort();
  const repositoryWriteModules = [...new Set(repositoryUsages.filter(usage => usage.operation === "WRITE").map(usage => usage.module))].sort();
  const nonRepositoryReadModules = [...new Set(nonRepositoryUsages.filter(usage => usage.operation === "READ").map(usage => usage.module))].sort();
  const nonRepositoryWriteModules = [...new Set(nonRepositoryUsages.filter(usage => usage.operation === "WRITE").map(usage => usage.module))].sort();
  const candidateStatus = repositoryModules.length === 0
    ? "NO_REPOSITORY_CANDIDATE_DETECTED"
    : repositoryModules.length === 1
      ? "SINGLE_REPOSITORY_MODULE_CANDIDATE"
      : "MULTIPLE_REPOSITORY_MODULES_REVIEW";
  return {
    model,
    delegate: model[0].toLowerCase() + model.slice(1),
    candidateStatus,
    candidateRepositoryModules: repositoryModules,
    allAccessingModules: allModules,
    readAccessingModules: readModules,
    writeAccessingModules: writeModules,
    repositoryReadModules,
    repositoryWriteModules,
    nonRepositoryReadModules,
    nonRepositoryWriteModules,
    routeAccessModules: modulesFor("ROUTE"),
    routeWriteModules: modulesFor("ROUTE", "WRITE"),
    controllerAccessModules: modulesFor("CONTROLLER"),
    controllerWriteModules: modulesFor("CONTROLLER", "WRITE"),
    serviceAccessModules: modulesFor("SERVICE"),
    serviceWriteModules: modulesFor("SERVICE", "WRITE"),
    workerAccessModules: modulesFor("WORKER"),
    workerWriteModules: modulesFor("WORKER", "WRITE"),
    otherAccessModules: modulesFor("OTHER"),
    repositoryUsageCount: repositoryUsages.length,
    nonRepositoryUsageCount: nonRepositoryUsages.length,
    repositoryUsages,
    nonRepositoryUsages,
  };
});

const ownershipHotspots = buildModelOwnershipHotspots(ownership);

const report = {
  reportType: "LOGISTIC_HUB_PRISMA_MODEL_ACCESS_AND_OWNERSHIP_CANDIDATES",
  schemaVersion: 1,
  source: "Prisma schema model delegates referenced by JavaScript under src/ and seed/",
  counts: {
    models: modelNames.length,
    sourceFilesScanned: files.length,
    modelDelegateUsages: usages.length,
    modelsWithRepositoryAccess: ownership.filter(item => item.repositoryUsageCount > 0).length,
    modelsWithNoRepositoryCandidate: ownership.filter(item => item.candidateRepositoryModules.length === 0).length,
    modelsWithMultipleRepositoryModules: ownership.filter(item => item.candidateRepositoryModules.length > 1).length,
    directDatabaseAccessOutsideRepository: usages.filter(item => item.layer !== "REPOSITORY").length,
    directReadsOutsideRepository: usages.filter(item => item.layer !== "REPOSITORY" && item.operation === "READ").length,
    directWritesOutsideRepository: usages.filter(item => item.layer !== "REPOSITORY" && item.operation === "WRITE").length,
    directRouteDelegateUsages: usages.filter(item => item.layer === "ROUTE").length,
    directRouteWrites: usages.filter(item => item.layer === "ROUTE" && item.operation === "WRITE").length,
    directControllerDelegateUsages: usages.filter(item => item.layer === "CONTROLLER").length,
    directControllerWrites: usages.filter(item => item.layer === "CONTROLLER" && item.operation === "WRITE").length,
    directServiceDelegateUsages: usages.filter(item => item.layer === "SERVICE").length,
    directServiceWrites: usages.filter(item => item.layer === "SERVICE" && item.operation === "WRITE").length,
    directWorkerDelegateUsages: usages.filter(item => item.layer === "WORKER").length,
    directWorkerWrites: usages.filter(item => item.layer === "WORKER" && item.operation === "WRITE").length,
    modelsWithNonRepositoryWrites: ownershipHotspots.length,
    modelsWithCrossModuleNonRepositoryWrites: ownershipHotspots.filter(item => item.nonRepositoryWriteModuleCount > 1).length,
    modelsWithMultipleRepositoryWriteModules: ownership.filter(item => item.repositoryWriteModules.length > 1).length,
    modelsWithMultipleNonRepositoryWriteModules: ownership.filter(item => item.nonRepositoryWriteModules.length > 1).length,
    rawSqlFiles: rawSqlFiles.length,
    transactionBoundaryFiles: transactionFiles.length,
  },
  ownershipCandidates: ownership,
  ownershipHotspots,
  usages,
  rawSqlFiles: rawSqlFiles.sort((a, b) => a.file.localeCompare(b.file)),
  transactionFiles: transactionFiles.sort((a, b) => a.file.localeCompare(b.file)),
  interpretation: [
    "Repository module usage is an ownership candidate, not an approved ownership declaration.",
    "Non-repository delegate usage is a direct-access review signal, not automatically a defect; inspect transaction and repository conventions before changing it.",
    "Models without detected delegate usage may be accessed through raw SQL, generic helpers, dynamic delegates or indirect abstractions.",
    "The analyzer detects common Prisma delegate method calls only; computed property access, destructured delegates, raw SQL table references and generated clients passed through unrecognized patterns may be missed.",
    "A model may legitimately be shared by multiple modules. The report requires human review and must not be used to generate automatic schema or permission changes.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Prisma models: " + report.counts.models,
    "Source files scanned: " + report.counts.sourceFilesScanned,
    "Detected model delegate usages: " + report.counts.modelDelegateUsages,
    "Models with repository candidates: " + report.counts.modelsWithRepositoryAccess,
    "Models with no repository candidate detected: " + report.counts.modelsWithNoRepositoryCandidate,
    "Models accessed by multiple repository modules: " + report.counts.modelsWithMultipleRepositoryModules,
    "Delegate accesses outside repository files: " + report.counts.directDatabaseAccessOutsideRepository,
    "Direct reads outside repository files: " + report.counts.directReadsOutsideRepository,
    "Direct writes outside repository files: " + report.counts.directWritesOutsideRepository,
    "Direct route writes: " + report.counts.directRouteWrites,
    "Direct controller writes: " + report.counts.directControllerWrites,
    "Direct service writes: " + report.counts.directServiceWrites,
    "Direct worker writes: " + report.counts.directWorkerWrites,
    "Models with multiple repository write modules: " + report.counts.modelsWithMultipleRepositoryWriteModules,
    "Models with multiple non-repository write modules: " + report.counts.modelsWithMultipleNonRepositoryWriteModules,
    "Raw SQL files: " + report.counts.rawSqlFiles,
    "Transaction boundary files: " + report.counts.transactionBoundaryFiles,
    "Models with non-repository writes: " + report.counts.modelsWithNonRepositoryWrites,
    "Models written by multiple non-repository modules: " + report.counts.modelsWithCrossModuleNonRepositoryWrites,
    "Top non-repository write fan-out:",
    ...report.ownershipHotspots.slice(0, 10).map(item =>
      "  " + item.model + ": " + item.nonRepositoryWriteUsageCount + " call sites / "
      + item.nonRepositoryWriteModuleCount + " modules / " + item.nonRepositoryWriteOccurrences + " occurrences"),
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
