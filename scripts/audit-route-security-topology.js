import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectExpressRouteMounts, expressRouterMethodPattern } from "./lib/express-route-mounts.js";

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
const relative = file => path.relative(ROOT, file).split(path.sep).join("/");

function matchingParen(source, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (character === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; index += 1; continue; }
    if (character === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (character === "'" || character === '"' || character === "\`") { quote = character; continue; }
    if (character === "(") depth += 1;
    if (character === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitTopLevel(source) {
  const parts = [];
  let start = 0;
  let paren = 0, bracket = 0, brace = 0;
  let quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index], next = source[index + 1];
    if (lineComment) { if (character === "\n") lineComment = false; continue; }
    if (blockComment) { if (character === "*" && next === "/") { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; index += 1; continue; }
    if (character === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (character === "'" || character === '"' || character === "\`") { quote = character; continue; }
    if (character === "(") paren += 1;
    else if (character === ")") paren -= 1;
    else if (character === "[") bracket += 1;
    else if (character === "]") bracket -= 1;
    else if (character === "{") brace += 1;
    else if (character === "}") brace -= 1;
    else if (character === "," && paren === 0 && bracket === 0 && brace === 0) {
      parts.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = source.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

function extractCalls(source, pattern) {
  const calls = [];
  for (const match of source.matchAll(pattern)) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    if (close < 0) continue;
    calls.push({
      index: match.index,
      end: close + 1,
      callee: match[0].replace(/\s*\($/, "").trim(),
      args: splitTopLevel(source.slice(open + 1, close)),
      rawArgs: source.slice(open + 1, close),
    });
  }
  return calls;
}

function literalString(value) {
  const text = value?.trim() ?? "";
  const match = text.match(/^(['"])([\s\S]*)\1$/);
  return match ? match[2] : null;
}

function importMap(source, importer) {
  const map = new Map();
  const pattern = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    if (!match[2].startsWith(".")) continue;
    const base = path.resolve(path.dirname(importer), match[2]);
    const candidates = [base, base + ".js", path.join(base, "index.js")];
    const resolved = candidates.find(candidate => existsSync(candidate) && path.extname(candidate) === ".js");
    if (!resolved) continue;
    for (const item of match[1].split(",")) {
      const [imported, local] = item.trim().split(/\s+as\s+/);
      map.set((local ?? imported).trim(), relative(resolved));
    }
  }
  return map;
}

function combinePath(prefix, routePath) {
  const combined = (prefix.replace(/\/+$/, "") + "/" + routePath.replace(/^\/+/, "")).replace(/\/+/g, "/");
  return combined.startsWith("/") ? combined : "/" + combined;
}

const files = (await walk(SRC)).sort((a, b) => a.localeCompare(b));
const sourceByPath = new Map();
for (const file of files) sourceByPath.set(relative(file), await readFile(file, "utf8"));

const appPath = "src/app.js";
const routeFiles = files.filter(file => /\.routes?\.js$/.test(file));
const routeFilePaths = routeFiles.map(relative);
const mountTopology = collectExpressRouteMounts({ root: ROOT, appPath, sourceByPath, routeFiles: routeFilePaths });
const appMounts = mountTopology.contexts;

function relatedSourceFor(filePath, maxDepth = 2) {
  const visited = new Set([filePath]);
  let frontier = [filePath];
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const next = [];
    for (const current of frontier) {
      const currentSource = sourceByPath.get(current) ?? "";
      for (const target of importMap(currentSource, path.join(ROOT, current)).values()) {
        if (visited.has(target) || !sourceByPath.has(target)) continue;
        visited.add(target);
        next.push(target);
      }
    }
    frontier = next;
  }
  return [...visited].map(file => sourceByPath.get(file) ?? "").join("\\n");
}

function localMiddlewareAliases(source) {
  const aliases = new Map();
  for (const match of source.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]*?);/g)) {
    const name = match[1];
    const value = match[2].trim();
    if (value.startsWith("[") && value.endsWith("]")) aliases.set(name, splitTopLevel(value.slice(1, -1)));
    else if (/^[A-Za-z_$][\w$]*(?:\s*\(|$)/.test(value)) aliases.set(name, [value]);
  }
  return aliases;
}

function expandMiddleware(expressions, aliases) {
  const expanded = [];
  for (const expression of expressions) {
    const value = expression.trim();
    const spread = value.match(/^\.\.\.([A-Za-z_$][\w$]*)$/);
    if (spread && aliases.has(spread[1])) expanded.push(...aliases.get(spread[1]));
    else if (/^[A-Za-z_$][\w$]*$/.test(value) && aliases.has(value)) expanded.push(...aliases.get(value));
    else expanded.push(value);
  }
  return expanded;
}

function controllerMethodSegment(source, methodName) {
  const match = new RegExp("\\b" + methodName + "\\s*:").exec(source);
  if (!match) return "";
  const start = match.index + match[0].length;
  let paren = 0, bracket = 0, brace = 0;
  let quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index], next = source[index + 1];
    if (lineComment) { if (character === "\n") lineComment = false; continue; }
    if (blockComment) { if (character === "*" && next === "/") { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; index += 1; continue; }
    if (character === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (character === "'" || character === '"' || character === "\`") { quote = character; continue; }
    if (character === "(") paren += 1;
    else if (character === ")") paren -= 1;
    else if (character === "[") bracket += 1;
    else if (character === "]") bracket -= 1;
    else if (character === "{") brace += 1;
    else if (character === "}") {
      if (brace === 0 && paren === 0 && bracket === 0) return source.slice(start, index);
      brace -= 1;
    } else if (character === "," && paren === 0 && bracket === 0 && brace === 0) {
      return source.slice(start, index);
    }
  }
  return source.slice(start);
}

function hasControllerValidation(routeExpressions, controllerBindings) {
  for (const expression of routeExpressions) {
    for (const match of expression.matchAll(/\b([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\b/g)) {
      const controllerPath = controllerBindings.get(match[1]);
      if (!controllerPath) continue;
      const controllerSource = sourceByPath.get(controllerPath) ?? "";
      const methodSource = controllerMethodSegment(controllerSource, match[2]);
      if (/\b(validate[A-Za-z0-9_]*|safeParse|parse)\s*\(/i.test(methodSource)) return true;
    }
  }
  return false;
}

function classifySignals(expressions, routePath, relatedSource, controllerValidationEvidence = false) {
  const text = expressions.join("\n");
  const webhookSignature = /webhook/i.test(routePath) && /verifySignature|timingSafeEqual|createHmac|signature/i.test(relatedSource);
  return {
    authentication: /\b(requireAuth|authMiddleware|requireIntegrationAuth|authenticate|requirePartner)\b/i.test(text) || webhookSignature,
    credentialProof: /\b(refreshToken|tokenSchema|apiKey|integrationCredential)\b/i.test(text),
    authorization: /\b(requireRole|roleMiddleware|requireAdmin|adminMiddleware|requireIntegrationScope|adminAccess|supportAccess|requirePartner)\b/i.test(text),
    csrfOrTrustedBrowser: /\b(csrf|requireTrustedBrowserRequest|trustedBrowser)\b/i.test(text),
    requestValidation: /\bvalidate[A-Za-z0-9_]*\b|\bsafeParse\s*\(|\bparse\s*\(/i.test(text) || controllerValidationEvidence,
    controllerValidationEvidence,
    rateLimiting: /\b(rate.?limit|createPersistentRateLimit|authRateLimit|refreshRateLimit|codeIssueLimit|codeVerifyLimit)\b/i.test(text),
    idempotency: /idempotency/i.test(text),
    webhookSignature,
    asyncErrorWrapper: /\b(asyncWrapper|asyncHandler|asyncWrap)\b/i.test(text),
  };
}

const endpoints = [];
const routeFileReports = [];
const unsupportedChainedRouteFiles = [];

for (const file of routeFiles) {
  const filePath = relative(file);
  const source = sourceByPath.get(filePath);
  const imports = importMap(source, file);
  const aliases = localMiddlewareAliases(source);
  const controllerBindings = new Map();
  for (const match of source.matchAll(/(?:\b(?:const|let|var)\s+|,)\s*([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
    const target = imports.get(match[2]);
    if (target && /\.controller\.js$/.test(target)) controllerBindings.set(match[1], target);
  }
  const fileMounts = appMounts.filter(mount => mount.sourceFile === filePath);
  const calls = extractCalls(source, expressRouterMethodPattern(source, "use|get|post|put|patch|delete|options|head|all"))
    .sort((a, b) => a.index - b.index);
  const inherited = [];
  const endpointsInFile = [];

  for (const call of calls) {
    if (call.callee.endsWith(".use")) {
      const pathPrefix = literalString(call.args[0]);
      const expressions = expandMiddleware(pathPrefix === null ? call.args : call.args.slice(1), aliases);
      inherited.push({ pathPrefix, expressions, line: source.slice(0, call.index).split("\n").length });
      continue;
    }
    const routePath = literalString(call.args[0]);
    if (routePath === null) continue;
    const method = call.callee.split(".").at(-1).toUpperCase();
    const routeExpressions = expandMiddleware(call.args.slice(1), aliases);
    const priorRouterMiddleware = inherited
      .filter(item => item.pathPrefix === null || routePath === item.pathPrefix || routePath.startsWith(item.pathPrefix.replace(/\/+$/, "") + "/"))
      .flatMap(item => item.expressions);
    const routeLine = source.slice(0, call.index).split("\n").length;

    for (const mount of fileMounts) {
      const expressions = [...mount.guards, ...priorRouterMiddleware, ...routeExpressions];
      const controllerValidationEvidence = hasControllerValidation(routeExpressions, controllerBindings);
      const signals = classifySignals(expressions, routePath, relatedSourceFor(filePath), controllerValidationEvidence);
      const fullPath = combinePath(mount.basePath, routePath);
      const mutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
      const publicRoute = /\/auth\/(register|login|password\/forgot|password\/reset|verify-email(?:\/resend)?|refresh)$/.test(fullPath)
        || /\/auth\/sessions\/(refresh|revoke)$/.test(fullPath)
        || /\/webhook\/paystack$/.test(fullPath)
        || /\/health(?:\/|$)/.test(fullPath)
        || fullPath === "/";
      const findings = [];
      if (mutation && !signals.authentication && !signals.credentialProof && !publicRoute) findings.push("REVIEW_AUTHENTICATION_SIGNAL");
      const validationInputEvidence = /:[A-Za-z][A-Za-z0-9_]*/.test(routePath) || /\breq\.(?:body|query|params|file|files)\b/.test(routeExpressions.join("\n"));
      if (mutation && validationInputEvidence && !signals.requestValidation) findings.push("REVIEW_VALIDATION_SIGNAL");
      if (mutation && /payment|refund|booking|shipment|dispatch|assign|settlement|reconcile|return|cancel|approve/i.test(fullPath) && !signals.idempotency) {
        findings.push("REVIEW_IDEMPOTENCY_REQUIREMENT");
      }
      const endpoint = {
        method,
        localPath: routePath,
        fullPath,
        module: filePath.split("/")[2] ?? "unknown",
        sourceFile: filePath,
        line: routeLine,
        mountOrder: mount.rootMountOrder,
        mountDepth: mount.depth,
        mountChain: mount.chain,
        mountGuards: mount.guards,
        routerMiddleware: priorRouterMiddleware,
        routeMiddlewareAndHandlers: routeExpressions,
        middlewareNames: [...new Set(expressions.flatMap(expression => [...expression.matchAll(/\b([A-Za-z_$][\w$]*)\s*(?=\(|,|$)/g)].map(match => match[1])))],
        signals,
        mutation,
        publicRouteHeuristic: publicRoute,
        reviewCandidates: findings,
        importedControllers: [...imports.entries()].filter(([name, target]) => /controller/i.test(name) || /\.controller\.js$/.test(target)).map(([, target]) => target),
        importedServices: [...imports.values()].filter(target => /\.service\.js$/.test(target)),
      };
      endpoints.push(endpoint);
      endpointsInFile.push(endpoint);
    }
  }

  const chainedCount = [...source.matchAll(/\brouter\.route\s*\(/g)].length;
  if (chainedCount) unsupportedChainedRouteFiles.push({ file: filePath, registrations: chainedCount });
  routeFileReports.push({
    file: filePath,
    module: filePath.split("/")[2] ?? "unknown",
    mounted: fileMounts.length > 0,
    mounts: fileMounts,
    endpointCount: endpointsInFile.length,
    inheritedMiddlewareRegistrations: inherited.length,
    controllerImports: [...imports.values()].filter(target => /\.controller\.js$/.test(target)),
    serviceImports: [...imports.values()].filter(target => /\.service\.js$/.test(target)),
    unresolvedChainedRouteRegistrations: chainedCount,
  });
}

const reviewCandidates = endpoints.flatMap(endpoint => endpoint.reviewCandidates.map(code => ({
  code,
  method: endpoint.method,
  path: endpoint.fullPath,
  sourceFile: endpoint.sourceFile,
  line: endpoint.line,
})));
const reviewCandidateCounts = Object.fromEntries([...new Set(reviewCandidates.map(item => item.code))].sort().map(code => [
  code,
  reviewCandidates.filter(item => item.code === code).length,
]));
const report = {
  reportType: "LOGISTIC_HUB_ROUTE_SECURITY_TOPOLOGY",
  schemaVersion: 1,
  source: "Static Express app mounts, router.use middleware, literal route registrations and route-file imports.",
  counts: {
    mountedRouterFiles: new Set(appMounts.map(item => item.sourceFile)).size,
    routerMounts: mountTopology.rootMounts.length,
    nestedRouterMounts: mountTopology.nestedMounts.length,
    routeFilesNotMounted: mountTopology.routeFilesNotMounted.length,
    routeFiles: routeFiles.length,
    mountedRouteFiles: routeFileReports.filter(item => item.mounted).length,
    endpointRegistrations: endpoints.length,
    mutationEndpoints: endpoints.filter(item => item.mutation).length,
    endpointsWithAuthenticationSignal: endpoints.filter(item => item.signals.authentication).length,
    endpointsWithAuthorizationSignal: endpoints.filter(item => item.signals.authorization).length,
    endpointsWithValidationSignal: endpoints.filter(item => item.signals.requestValidation).length,
    endpointsWithRateLimitSignal: endpoints.filter(item => item.signals.rateLimiting).length,
    endpointsWithIdempotencySignal: endpoints.filter(item => item.signals.idempotency).length,
    endpointsWithCsrfSignal: endpoints.filter(item => item.signals.csrfOrTrustedBrowser).length,
    reviewCandidates: reviewCandidates.length,
    unsupportedChainedRouteFiles: unsupportedChainedRouteFiles.length,
  },
  mounts: mountTopology.rootMounts,
  nestedMounts: mountTopology.nestedMounts,
  routeFilesNotMounted: mountTopology.routeFilesNotMounted,
  unresolvedNestedMounts: mountTopology.unresolvedNestedMounts,
  mountCycles: mountTopology.mountCycles,
  endpoints: endpoints.sort((a, b) => a.fullPath.localeCompare(b.fullPath) || a.method.localeCompare(b.method)),
  routeFiles: routeFileReports.sort((a, b) => a.file.localeCompare(b.file)),
  reviewCandidates,
  unsupportedChainedRouteFiles,
  interpretation: [
    "Security signals are static evidence, not proof of correct authorization, resource ownership, validation coverage or vulnerability.",
    "Public-route classification is heuristic and exists only to avoid flagging known authentication/webhook/health entrypoints as missing authentication.",
    "Inline handlers are scanned for validation calls, but dynamic middleware factories and computed route paths may be incomplete.",
    "File-level controller/service imports are not attributed to a specific handler invocation.",
    "Review candidates require human inspection; do not automatically add authentication, idempotency or validators based solely on this report.",
    "Chained router.route(...).get/post registrations are counted as unsupported and must be inspected separately.",
  ],
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Router mounts: " + report.counts.routerMounts,
    "Nested router mounts: " + report.counts.nestedRouterMounts,
    "Route files not mounted: " + report.counts.routeFilesNotMounted,
    "Route files: " + report.counts.routeFiles,
    "Mounted route files: " + report.counts.mountedRouteFiles,
    "Endpoint registrations: " + report.counts.endpointRegistrations,
    "Mutation endpoints: " + report.counts.mutationEndpoints,
    "Authentication signal: " + report.counts.endpointsWithAuthenticationSignal,
    "Authorization signal: " + report.counts.endpointsWithAuthorizationSignal,
    "Validation signal: " + report.counts.endpointsWithValidationSignal,
    "Rate-limit signal: " + report.counts.endpointsWithRateLimitSignal,
    "Idempotency signal: " + report.counts.endpointsWithIdempotencySignal,
    "Review candidates: " + report.counts.reviewCandidates,
    ...Object.entries(reviewCandidateCounts).map(([code, count]) => code + ": " + count),
    ...Object.keys(reviewCandidateCounts).flatMap(code => reviewCandidates.filter(item => item.code === code).slice(0, 5).map(item => "  " + item.method + " " + item.path + " (" + item.sourceFile + ":" + item.line + ")")),
    "Unsupported chained route files: " + report.counts.unsupportedChainedRouteFiles,
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
