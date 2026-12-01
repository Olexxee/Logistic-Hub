import path from "node:path";

function matchingParen(source, openIndex) {
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let index = openIndex; index < source.length; index += 1) {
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
    if (character === "(") depth += 1;
    else if (character === ")" && --depth === 0) return index;
  }
  return -1;
}

function splitTopLevel(source) {
  const parts = [];
  let start = 0, paren = 0, bracket = 0, brace = 0;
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

function calls(source, pattern) {
  const result = [];
  for (const match of source.matchAll(pattern)) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    if (close < 0) continue;
    result.push({ index: match.index, end: close + 1, callee: match[0].replace(/\s*\($/, "").trim(), method: match[1], args: splitTopLevel(source.slice(open + 1, close)) });
  }
  return result;
}

function literalString(value) {
  const text = value?.trim() ?? "";
  const match = text.match(/^(['"])([\s\S]*)\1$/);
  return match ? match[2] : null;
}

function combinePath(prefix, child) {
  if (!child || child === "/") return prefix || "/";
  const combined = ((prefix || "").replace(/\/+$/, "") + "/" + child.replace(/^\/+/, "")).replace(/\/+/g, "/");
  return combined.startsWith("/") ? combined : "/" + combined;
}

function resolveImport(importer, specifier, root, sourceByPath) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(path.join(root, importer)), specifier);
  const candidates = [base, base + ".js", path.join(base, "index.js")];
  return candidates.map(file => path.relative(root, file).split(path.sep).join("/")).find(file => sourceByPath.has(file)) ?? null;
}

function importsFor(source, importer, root, sourceByPath) {
  const bindings = new Map();
  const pattern = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']|import\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[2] ?? match[4];
    const target = resolveImport(importer, specifier, root, sourceByPath);
    if (!target) continue;
    const names = match[1]
      ? match[1].split(",").map(value => value.trim().split(/\s+as\s+/).at(-1))
      : [match[3]];
    for (const name of names) bindings.set(name.trim(), target);
  }
  return bindings;
}

function importedRouterExpression(expression, imports, routeFileSet) {
  const text = expression.trim();
  const identifier = text.match(/^([A-Za-z_$][\w$]*)/);
  if (!identifier) return null;
  const target = imports.get(identifier[1]);
  if (!target || !routeFileSet.has(target)) return null;
  return { binding: identifier[1], sourceFile: target };
}

export function getExpressRouterNames(source) {
  const names = [...source.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:express\.)?Router\s*\(/g)].map(match => match[1]);
  return [...new Set(names.length ? names : ["router"])];
}

export function expressRouterMethodPattern(source, methods) {
  const names = getExpressRouterNames(source).join("|");
  return new RegExp("\\b(?:" + names + ")\\.(" + methods + ")\\s*\\(", "g");
}

export function expressRouterCalls(source, methods) {
  return calls(source, expressRouterMethodPattern(source, methods));
}

export function literalRouteString(value) {
  return literalString(value);
}

export function collectExpressRouteMounts({ root, appPath = "src/app.js", sourceByPath, routeFiles }) {
  const routeFileSet = new Set(routeFiles);
  const appSource = sourceByPath.get(appPath);
  if (!appSource) throw new Error("Express app source missing: " + appPath);
  const appImports = importsFor(appSource, appPath, root, sourceByPath);
  const rootMounts = [];
  const mountedRoutersWithoutSource = [];

  for (const call of calls(appSource, /\bapp\.use\s*\(/g)) {
    const basePath = literalString(call.args[0]);
    if (basePath === null) continue;
    let selected = null;
    for (const expression of call.args.slice(1)) {
      const match = importedRouterExpression(expression, appImports, routeFileSet);
      if (match) { selected = { ...match, expression }; break; }
    }
    if (!selected) {
      const names = call.args.slice(1).map(value => value.trim()).filter(value => /Router$/.test(value));
      if (names.length) mountedRoutersWithoutSource.push({ basePath, router: names[0] });
      continue;
    }
    rootMounts.push({
      router: selected.binding,
      sourceFile: selected.sourceFile,
      basePath,
      guards: call.args.slice(1).filter(value => value.trim() !== selected.expression.trim()),
      order: rootMounts.length + 1,
    });
  }

  const contexts = [];
  const nestedMounts = [];
  const unresolvedNestedMounts = [];
  const mountCycles = [];

  function visit(file, context, ancestry) {
    if (ancestry.includes(file)) {
      mountCycles.push([...ancestry, file]);
      return;
    }
    contexts.push({ ...context, sourceFile: file });
    const source = sourceByPath.get(file);
    if (!source) return;
    const imports = importsFor(source, file, root, sourceByPath);
    const nextAncestry = [...ancestry, file];
    const inheritedMiddleware = [];

    for (const call of calls(source, expressRouterMethodPattern(source, "use"))) {
      const firstPath = literalString(call.args[0]);
      const childPath = firstPath ?? "";
      const candidates = firstPath === null ? call.args : call.args.slice(1);
      let selected = null;
      for (const expression of candidates) {
        const match = importedRouterExpression(expression, imports, routeFileSet);
        if (match) { selected = { ...match, expression }; break; }
      }
      if (!selected) {
        const expressions = firstPath === null ? call.args : call.args.slice(1);
        if (expressions.length) inheritedMiddleware.push({ pathPrefix: firstPath, expressions });
        for (const expression of candidates) {
          const factory = expression.trim().match(/^([A-Za-z_$][\w$]*)\s*\(/);
          if (factory && !imports.has(factory[1]) && /Router$/.test(factory[1])) {
            unresolvedNestedMounts.push({ parentFile: file, factory: factory[1], path: childPath });
          }
        }
        continue;
      }
      const inherited = inheritedMiddleware
        .filter(item => item.pathPrefix === null || item.pathPrefix === "" || item.pathPrefix === "/" || childPath === item.pathPrefix || childPath.startsWith(item.pathPrefix.replace(/\/+$/, "") + "/"))
        .flatMap(item => item.expressions);
      const middleware = [...inherited, ...candidates.filter(value => value.trim() !== selected.expression.trim())];
      const nested = {
        parentFile: file,
        sourceFile: selected.sourceFile,
        router: selected.binding,
        factoryExpression: selected.expression,
        path: childPath,
        middleware,
        rootMountOrder: context.rootMountOrder,
        depth: context.depth + 1,
      };
      nestedMounts.push(nested);
      visit(selected.sourceFile, {
        router: selected.binding,
        basePath: combinePath(context.basePath, childPath),
        guards: [...context.guards, ...middleware],
        rootMountOrder: context.rootMountOrder,
        depth: context.depth + 1,
        chain: [...context.chain, { file, router: selected.binding, path: childPath }],
      }, nextAncestry);
    }
  }

  for (const mount of rootMounts) {
    visit(mount.sourceFile, {
      router: mount.router,
      basePath: mount.basePath,
      guards: mount.guards,
      rootMountOrder: mount.order,
      depth: 0,
      chain: [{ file: appPath, router: mount.router, path: mount.basePath }],
    }, []);
  }

  const mountedFiles = new Set(contexts.map(context => context.sourceFile));
  const routeFilesNotMounted = routeFiles.filter(file => !mountedFiles.has(file)).sort();
  return {
    rootMounts,
    nestedMounts,
    contexts,
    mountedRoutersWithoutSource,
    unresolvedNestedMounts,
    mountCycles,
    routeFilesNotMounted,
  };
}
