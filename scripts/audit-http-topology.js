import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectExpressRouteMounts, expressRouterCalls, literalRouteString } from "./lib/express-route-mounts.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");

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

function layerFor(file) {
  if (/\.repository\.js$|\.repo\.js$/.test(file)) return "REPOSITORY";
  if (file.includes("/shared/jobs/") || /worker/i.test(file)) return "WORKER";
  if (/\.routes\.js$|\.route\.js$/.test(file)) return "ROUTE";
  if (/\.controller\.js$/.test(file)) return "CONTROLLER";
  if (/\.validators\.js$|\.validator\.js$|\.schemas\.js$/.test(file)) return "VALIDATOR";
  if (/\.middleware\.js$/.test(file)) return "MIDDLEWARE";
  if (/\.service\.js$/.test(file)) return "SERVICE";
  if (file.startsWith("src/shared/")) return "SHARED";
  return "OTHER";
}

function combinePath(prefix, routePath) {
  const combined = (prefix.replace(/\/+$/, "") + "/" + routePath.replace(/^\/+/, "")).replace(/\/+/g, "/");
  return combined.startsWith("/") ? combined : "/" + combined;
}

function parseImports(source, importer) {
  const imports = [];
  const pattern = /(?:^|\n)\s*import\s+(?:\{([^}]+)\}\s*from\s*|([A-Za-z_$][\w$]*)\s+from\s*)["']([^"']+)["']/gm;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[3];
    const resolved = resolveLocalImport(importer, specifier);
    if (resolved === null) continue;
    if (resolved === false) {
      imports.push({ specifier, resolved: null, layer: "UNRESOLVED", bindings: [] });
      continue;
    }
    const bindings = match[1]
      ? match[1].split(",").map(value => value.trim().split(/\s+as\s+/).at(-1))
      : [match[2]];
    imports.push({
      specifier,
      resolved: relativePath(resolved),
      layer: layerFor(relativePath(resolved)),
      bindings,
    });
  }
  return imports;
}

const allFiles = await walk(SRC);
const routeFiles = allFiles.filter(file => /\.routes\.js$|\.route\.js$/.test(file)).map(relativePath);
const sourceByPath = new Map();
for (const file of allFiles) sourceByPath.set(relativePath(file), await readFile(file, "utf8"));
const appPath = "src/app.js";
const mountTopology = collectExpressRouteMounts({ root: ROOT, appPath, sourceByPath, routeFiles });
const mounts = mountTopology.rootMounts;
const mountContexts = mountTopology.contexts;
const endpoints = [];
const routeInventory = [];
const mountedRouteFiles = new Set();
for (const filePath of routeFiles) {
  const source = sourceByPath.get(filePath);
  const file = path.join(ROOT, filePath);
  const module = filePath.split("/")[2] ?? "unknown";
  const imports = parseImports(source, file);
  const serviceImports = imports.filter(item => item.layer === "SERVICE");
  const controllerImports = imports.filter(item => item.layer === "CONTROLLER");
  const repositoryImports = imports.filter(item => item.layer === "REPOSITORY");
  const validatorImports = imports.filter(item => item.layer === "VALIDATOR");
  const middlewareImports = imports.filter(item => item.layer === "MIDDLEWARE");
  const guardCandidates = imports.flatMap(item => item.bindings.map(binding => ({
    binding,
    sourceFile: item.resolved,
    sourceLayer: item.layer,
  }))).filter(item => /auth|role|permission|require|validate|rate|csrf|owner|scope|admin/i.test(item.binding));

  const fileMounts = mountContexts.filter(mount => mount.sourceFile === filePath);
  const fileEndpoints = [];
  for (const call of expressRouterCalls(source, "get|post|put|patch|delete|options|head|all")) {
    const routePath = literalRouteString(call.args[0]);
    if (routePath === null) continue;
    const method = call.method.toUpperCase();
    const line = source.slice(0, call.index).split("\n").length;
    for (const mount of fileMounts) {
      fileEndpoints.push({
        method,
        routePath,
        fullPath: combinePath(mount.basePath, routePath),
        basePath: mount.basePath,
        router: mount.router,
        sourceFile: filePath,
        module,
        line,
        mountOrder: mount.rootMountOrder,
        mountDepth: mount.depth,
        mountChain: mount.chain,
        mountGuards: mount.guards,
      });
    }
  }
  for (const call of expressRouterCalls(source, "route")) {
    const routePath = literalRouteString(call.args[0]);
    if (routePath === null) continue;
    const line = source.slice(0, call.index).split("\n").length;
    const semicolon = source.indexOf(";", call.end);
    const tail = source.slice(call.end, semicolon < 0 ? undefined : semicolon);
    const chainMethods = [...tail.matchAll(/\.\s*(get|post|put|patch|delete|options|head|all)\s*\(/g)].map(item => item[1].toUpperCase());
    for (const mount of fileMounts) {
      for (const method of chainMethods.length ? chainMethods : ["CHAINED"]) {
        fileEndpoints.push({
          method,
          routePath,
          fullPath: combinePath(mount.basePath, routePath),
          basePath: mount.basePath,
          router: mount.router,
          sourceFile: filePath,
          module,
          line,
          mountOrder: mount.rootMountOrder,
          mountDepth: mount.depth,
          mountChain: mount.chain,
          mountGuards: mount.guards,
        });
      }
    }
  }

  if (fileMounts.length) mountedRouteFiles.add(filePath);
  endpoints.push(...fileEndpoints);
  routeInventory.push({
    file: filePath,
    module,
    mounted: fileMounts.length > 0,
    mounts: fileMounts,
    endpointCount: fileEndpoints.length,
    serviceImports: serviceImports.map(item => item.resolved),
    controllerImports: controllerImports.map(item => item.resolved),
    repositoryImports: repositoryImports.map(item => item.resolved),
    validatorImports: validatorImports.map(item => item.resolved),
    middlewareImports: middlewareImports.map(item => item.resolved),
    guardCandidates,
    unresolvedLocalImports: imports.filter(item => item.layer === "UNRESOLVED"),
  });
}

const mountedRoutersWithoutSource = mountTopology.mountedRoutersWithoutSource;
const report = {
  reportType: "LOGISTIC_HUB_HTTP_ROUTE_TOPOLOGY",
  schemaVersion: 1,
  source: "Static Express app mounts and router method registrations under src/modules/",
  counts: {
    routeFiles: routeFiles.length,
    mountedRouteFiles: mountedRouteFiles.size,
    routeFilesNotMounted: mountTopology.routeFilesNotMounted.length,
    nestedMountedRouteFiles: new Set(mountTopology.nestedMounts.map(item => item.sourceFile)).size,
    routerMounts: mounts.length,
    nestedRouterMounts: mountTopology.nestedMounts.length,
    endpointRegistrations: endpoints.length,
    uniqueMethodPathPairs: new Set(endpoints.map(item => item.method + " " + item.fullPath)).size,
    routeFilesImportingServices: routeInventory.filter(item => item.serviceImports.length > 0).length,
    routeFilesImportingControllers: routeInventory.filter(item => item.controllerImports.length > 0).length,
    routeFilesImportingRepositories: routeInventory.filter(item => item.repositoryImports.length > 0).length,
    unresolvedLocalImports: routeInventory.reduce((total, item) => total + item.unresolvedLocalImports.length, 0),
    mountedRoutersWithoutSource: mountedRoutersWithoutSource.length,
  },
  mounts,
  nestedMounts: mountTopology.nestedMounts,
  routeFilesNotMounted: mountTopology.routeFilesNotMounted,
  unresolvedNestedMounts: mountTopology.unresolvedNestedMounts,
  mountCycles: mountTopology.mountCycles,
  endpoints: endpoints.sort((a, b) => a.fullPath.localeCompare(b.fullPath) || a.method.localeCompare(b.method) || a.sourceFile.localeCompare(b.sourceFile)),
  routeFiles: routeInventory.sort((a, b) => a.file.localeCompare(b.file)),
  mountedRoutersWithoutSource,
  interpretation: [
    "Endpoint records are source registrations, not proof the endpoint is reachable, authorized correctly or enabled in production.",
    "File-level service/controller/validator/middleware imports are not attributed to individual endpoints.",
    "Only literal router method paths and statically imported nested router factories/instances are discovered. Computed paths and unusual route factories may be incomplete.",
    "The mount graph recursively expands imported router factories passed to router.use(). Route files still outside the graph may be legacy, intentionally disabled or dynamically mounted; review before deletion.",
    "Route-level direct Prisma access is reported separately by the model ownership analyzer.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Route files: " + report.counts.routeFiles,
    "Mounted route files: " + report.counts.mountedRouteFiles,
    "Route files not reachable from app mount graph: " + report.counts.routeFilesNotMounted,
    "Router mounts in app.js: " + report.counts.routerMounts,
    "Nested router mounts: " + report.counts.nestedRouterMounts,
    "Endpoint registrations: " + report.counts.endpointRegistrations,
    "Unique method/path pairs: " + report.counts.uniqueMethodPathPairs,
    "Route files importing services: " + report.counts.routeFilesImportingServices,
    "Route files importing controllers: " + report.counts.routeFilesImportingControllers,
    "Route files importing repositories: " + report.counts.routeFilesImportingRepositories,
    "Unresolved route imports: " + report.counts.unresolvedLocalImports,
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
