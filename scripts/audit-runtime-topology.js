import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appPath = path.join(ROOT, "src/app.js");
const serverPath = path.join(ROOT, "src/server.js");
const [appSource, serverSource] = await Promise.all([
  readFile(appPath, "utf8"),
  readFile(serverPath, "utf8"),
]);

const importSources = new Map();
const namedImportPattern = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
for (const match of appSource.matchAll(namedImportPattern)) {
  for (const binding of match[1].split(",")) {
    const [imported, local] = binding.trim().split(/\s+as\s+/);
    importSources.set((local ?? imported).trim(), match[2]);
  }
}

const routeMounts = [];
const routePattern = /app\.use\(\s*["']([^"']+)["']\s*,\s*([^;]+?)\);/g;
for (const match of appSource.matchAll(routePattern)) {
  const bindings = match[2].match(/[A-Za-z_$][\w$]*/g) ?? [];
  const router = bindings.find(binding => /Router$/.test(binding));
  if (!router) continue;
  routeMounts.push({
    order: routeMounts.length + 1,
    basePath: match[1],
    router,
    sourcePath: importSources.get(router) ?? null,
    guards: bindings.filter(binding => binding !== router && binding !== "app"),
  });
}

const terminalHandlers = ["notFoundHandler", "errorHandler"].map(handler => ({
  handler,
  registered: new RegExp(`app\\.use\\(\\s*${handler}\\s*\\)`).test(appSource),
  order: appSource.indexOf(`app.use(${handler})`),
})).filter(item => item.registered).sort((a, b) => a.order - b.order).map(({ handler }, index) => ({ handler, order: index + 1 }));

const workerImports = new Map();
const workerImportPattern = /import\s*\{\s*(create[A-Za-z0-9]+Worker)\s*\}\s*from\s*["']([^"']+)["']/g;
for (const match of serverSource.matchAll(workerImportPattern)) workerImports.set(match[1], match[2]);

const startFunctionBodies = new Map();
const startFunctionPattern = /function\s+(start[A-Za-z0-9]+Worker)\s*\([^)]*\)\s*\{([\s\S]*?)(?=\n(?:async\s+)?function\s|\nconst\s+server\b|$)/g;
for (const match of serverSource.matchAll(startFunctionPattern)) startFunctionBodies.set(match[1], match[2]);

const workerEntries = [...workerImports].map(([factory, sourcePath]) => {
  const owner = [...startFunctionBodies].find(([, body]) => body.includes(factory + "("));
  const startFunction = owner?.[0] ?? null;
  const defined = Boolean(startFunction);
  const startedAtStartup = Boolean(startFunction && new RegExp("^\\s*" + startFunction + "\\(\\);?", "m").test(serverSource));
  return { factory, sourcePath, startFunction, defined, startedAtStartup };
}).sort((a, b) => a.factory.localeCompare(b.factory));

const report = {
  reportType: "LOGISTIC_HUB_RUNTIME_COMPOSITION",
  schemaVersion: 1,
  sourceFiles: ["src/app.js", "src/server.js"],
  routeMountCount: routeMounts.length,
  routeMounts,
  terminalHandlers,
  embeddedWorkers: workerEntries,
  observations: [
    "Express router registration order is preserved as a sequence; it is not topologically sorted.",
    "Worker startup is initiated from the HTTP server listening callback after the initial database connectivity check.",
    "A worker factory import or start-function definition does not prove that the worker is started; startedAtStartup is derived from explicit startup calls.",
    "This report does not infer route methods, per-route authorization inside routers, service-to-service calls or runtime reachability.",
  ],
  limitations: [
    "This is a source-derived runtime composition inventory, not a live process inspection.",
    "Router internals, middleware registered inside routers and conditionally mounted routes require deeper route-level analysis.",
    "Worker execution, poll health, retry behavior and shutdown correctness require runtime tests and operational telemetry.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    `Express router mounts: ${report.routeMountCount}`,
    `Terminal handlers: ${terminalHandlers.map(item => item.handler).join(", ")}`,
    `Embedded worker factories: ${workerEntries.length}`,
    `Workers with explicit startup calls: ${workerEntries.filter(item => item.startedAtStartup).length}`,
    `Defined but not explicitly started: ${workerEntries.filter(item => item.defined && !item.startedAtStartup).map(item => item.factory).join(", ") || "none"}`,
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
