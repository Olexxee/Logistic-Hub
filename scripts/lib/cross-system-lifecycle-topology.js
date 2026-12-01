const PSEUDO_STATES = new Set([
  "EXTERNAL_INTEGRATION_QUOTE_VERIFIED",
  "ELIGIBLE_PRE_PICKUP_STATE",
  "ELIGIBLE_NONTERMINAL_STATE",
]);
const LIFECYCLE_DEFINITIONS = [
  { key: "parcelBooking", enumName: "BookingStatus", delegate: "parcelBooking" },
  { key: "rideBooking", enumName: "RideStatus", delegate: "rideBooking" },
  { key: "driverAssignment", enumName: "AssignmentStatus", delegate: "driverAssignment" },
  { key: "deliveryLeg", enumName: "DeliveryLegStatus", delegate: "deliveryLeg" },
];

export function parsePrismaEnums(schema) {
  const enums = new Map();
  const pattern = /^\s*enum\s+([A-Za-z0-9_]+)\s*\{([\s\S]*?)^\s*\}/gm;
  for (const match of schema.matchAll(pattern)) {
    const values = match[2].split("\n")
      .map(line => line.replace(/\/\/.*$/, "").trim())
      .filter(line => /^[A-Za-z_][A-Za-z0-9_]*$/.test(line));
    enums.set(match[1], values);
  }
  return enums;
}

export function parsePrismaEnumFieldUsage(schema, enums = parsePrismaEnums(schema)) {
  const fields = [];
  const modelPattern = /^\\s*model\\s+([A-Za-z0-9_]+)\\s*\\{([\\s\\S]*?)^\\s*\\}/gm;
  for (const match of schema.matchAll(modelPattern)) {
    const model = match[1];
    for (const rawLine of match[2].split("\\n")) {
      const line = rawLine.replace(/\\/\\/.*$/, "").trim();
      const field = /^([A-Za-z_][A-Za-z0-9_]*)\\s+([A-Za-z_][A-Za-z0-9_]*)(?:\\?|\\[\\])?(?:\\s|$)/.exec(line);
      if (!field || !enums.has(field[2])) continue;
      fields.push({
        model,
        delegate: model[0].toLowerCase() + model.slice(1),
        field: field[1],
        enumName: field[2],
      });
    }
  }
  return fields;
}

function containsToken(source, token) {
  return new RegExp("\\b" + token + "\\b").test(source);
}
function linesContaining(source, token) {
  return source.split("\n").flatMap((line, index) =>
    containsToken(line, token) ? [{ line: index + 1, token }] : []);
}
function referencesForState(state, files) {
  const refs = [];
  for (const file of files) {
    const matches = linesContaining(file.content, state);
    if (matches.length) refs.push({
      file: file.path,
      layer: file.layer,
      occurrences: matches.length,
      lines: matches.slice(0, 12),
    });
  }
  return refs;
}
function transitionCooccurrence(transition, files, layer) {
  if (PSEUDO_STATES.has(transition.from) || PSEUDO_STATES.has(transition.to)) return [];
  return files.filter(file => file.layer === layer &&
    containsToken(file.content, transition.from) && containsToken(file.content, transition.to))
    .map(file => file.path);
}

function findBalancedEnd(source, start, open, close) {
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = start; index < source.length; index += 1) {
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
      if (character === "\\") { index += 1; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; index += 1; continue; }
    if (character === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (character === "'" || character === '"' || character === "`") { quote = character; continue; }
    if (character === open) depth += 1;
    else if (character === close) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function objectPropertyBody(source, property) {
  const match = new RegExp("\\b" + property + "\\s*:\\s*\\{").exec(source);
  if (!match) return null;
  const open = source.indexOf("{", match.index);
  const close = findBalancedEnd(source, open, "{", "}");
  return close < 0 ? null : source.slice(open + 1, close);
}

function propertyExpression(source, property) {
  const match = new RegExp("(?:^|,)\\s*" + property + "\\s*:").exec(source);
  if (!match) return null;
  const start = match.index + match[0].lastIndexOf(":") + 1;
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (lineComment) { if (character === "\n") lineComment = false; continue; }
    if (blockComment) { if (character === "*" && next === "/") { blockComment = false; index += 1; } continue; }
    if (quote) {
      if (character === "\\") { index += 1; continue; }
      if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; index += 1; continue; }
    if (character === "/" && next === "*") { blockComment = true; index += 1; continue; }
    if (character === "'" || character === '"' || character === "`") { quote = character; continue; }
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") {
      if (depth === 0) return source.slice(start, index).trim();
      depth -= 1;
    } else if (character === "," && depth === 0) {
      return source.slice(start, index).trim();
    }
  }
  return source.slice(start).trim();
}

function statusValue(value) {
  if (value === null) return { kind: "UNSPECIFIED", value: null };
  const literal = /^(?:"([^"]+)"|'([^']+)')$/.exec(value);
  if (literal) return { kind: "STATIC", value: literal[1] ?? literal[2] };
  return { kind: "DYNAMIC", expression: value.replace(/\s+/g, " ").slice(0, 160) };
}

function maskNonCode(source) {
  const output = source.split("");
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (character === "\n") lineComment = false;
      else output[index] = " ";
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") {
        output[index] = " ";
        output[index + 1] = " ";
        blockComment = false;
        index += 1;
      } else if (character !== "\n") output[index] = " ";
      continue;
    }
    if (quote) {
      if (character !== "\n") output[index] = " ";
      if (character === "\\") {
        if (index + 1 < source.length && source[index + 1] !== "\n") output[index + 1] = " ";
        index += 1;
      } else if (character === quote) quote = null;
      continue;
    }
    if (character === "/" && next === "/") {
      output[index] = " ";
      output[index + 1] = " ";
      lineComment = true;
      index += 1;
    } else if (character === "/" && next === "*") {
      output[index] = " ";
      output[index + 1] = " ";
      blockComment = true;
      index += 1;
    } else if (character === "'" || character === '"' || character === "`") {
      output[index] = " ";
      quote = character;
    }
  }
  return output.join("");
}

export function extractPrismaStatusWrites(source, filePath = "unknown", statusField = "status") {
  const writes = [];
  const code = maskNonCode(source);
  const callPattern = /\b(?:tx|prismaClient|prisma|db)\.([A-Za-z_$][\w$]*)\.(updateMany|update|create|upsert)\s*\(/g;
  for (const match of code.matchAll(callPattern)) {
    const open = source.indexOf("(", match.index);
    const close = findBalancedEnd(source, open, "(", ")");
    if (close < 0) continue;
    const call = source.slice(open + 1, close);
    const data = objectPropertyBody(call, "data");
    if (data === null) continue;
    const toExpression = propertyExpression(data, statusField);
    if (toExpression === null) continue;
    const where = objectPropertyBody(call, "where");
    const fromExpression = where === null ? null : propertyExpression(where, statusField);
    const method = match[2];
    const prefix = source.slice(0, match.index);
    writes.push({
      file: filePath,
      line: prefix.split("\n").length,
      delegate: match[1],
      statusField,
      method,
      from: method === "create" ? { kind: "INITIAL", value: null } : statusValue(fromExpression),
      to: statusValue(toExpression),
      compareAndSet: method === "updateMany" && fromExpression !== null,
      transactionApiInFile: /\.\$transaction\s*\(/.test(source) || /serializableTransaction\s*\(/.test(source),
      bookingEventWriteInFile: /bookingEvent\.(?:create|createMany)\s*\(/.test(source),
      auditWriteInFile: /(?:operationalAuditEvent|auditEvent)\.(?:create|createMany)\s*\(/.test(source),
      guardSignals: {
        ownership: /(?:userId|actorUserId|ownerId)/.test(source),
        transitionPolicy: /(?:isAllowed\w*Transition|allowedTransitions|ALLOWED_\w+_TRANSITIONS)/.test(source),
        eligibility: /(?:Eligibility|eligibility|isEligible)/.test(source),
        idempotency: /(?:idempotencyKey|Idempotency-Key|idempotency)/.test(source),
      },
    });
  }
  return writes;
}

function sourceTransitionEvidence(definition, transition, writes) {
  if (PSEUDO_STATES.has(transition.from) || PSEUDO_STATES.has(transition.to)) return {
    status: "NOT_APPLICABLE_PSEUDO_STATE",
    exactWriteCount: 0,
    dynamicWriteCount: 0,
    writes: [],
  };
  const candidates = writes.filter(write => write.delegate === definition.delegate);
  const exact = candidates.filter(write =>
    write.from.kind === "STATIC" && write.from.value === transition.from
    && write.to.kind === "STATIC" && write.to.value === transition.to);
  const dynamic = candidates.filter(write =>
    (write.from.kind === "STATIC" && write.from.value === transition.from)
    && write.to.kind === "DYNAMIC");
  const selected = [...exact, ...dynamic];
  return {
    status: exact.length
      ? "EXACT_SOURCE_STATUS_WRITE_FOUND"
      : dynamic.length
        ? "DYNAMIC_SOURCE_STATUS_WRITE_FOUND"
        : "NO_EXACT_SOURCE_STATUS_WRITE_FOUND",
    exactWriteCount: exact.length,
    dynamicWriteCount: dynamic.length,
    writes: selected.map(write => ({
      file: write.file,
      line: write.line,
      delegate: write.delegate,
      method: write.method,
      from: write.from,
      to: write.to,
      compareAndSet: write.compareAndSet,
      transactionApiInFile: write.transactionApiInFile,
      bookingEventWriteInFile: write.bookingEventWriteInFile,
      auditWriteInFile: write.auditWriteInFile,
      guardSignals: write.guardSignals,
    })),
  };
}

function lifecycleFor(definition, documented, enums, files) {
  const enumValues = enums.get(definition.enumName) ?? [];
  const sourceWrites = files.filter(file => file.layer === "source")
    .flatMap(file => extractPrismaStatusWrites(file.content, file.path))
    .filter(write => write.delegate === definition.delegate);
  const documentedStates = [...new Set(documented?.states ?? [])].sort();
  const stateEvidence = documentedStates.map(state => {
    const codeReferences = referencesForState(state, files.filter(file => file.layer === "source"));
    const testReferences = referencesForState(state, files.filter(file => file.layer === "test"));
    const isPseudoState = PSEUDO_STATES.has(state);
    return {
      state,
      kind: isPseudoState ? "DOCUMENTED_SELECTOR_OR_EXTERNAL_ENTRY" : "PERSISTED_STATE_CANDIDATE",
      presentInPrismaEnum: enumValues.includes(state),
      codeReferenceFiles: codeReferences,
      testReferenceFiles: testReferences,
      sourceReferenceFileCount: codeReferences.length,
      testReferenceFileCount: testReferences.length,
    };
  });
  const transitions = (documented?.transitions ?? []).map(transition => {
    const codeFiles = transitionCooccurrence(transition, files, "source");
    const testFiles = transitionCooccurrence(transition, files, "test");
    return {
      ...transition,
      evidence: {
        sourceStatusWrite: sourceTransitionEvidence(definition, transition, sourceWrites),
        codeCooccurrenceFiles: codeFiles,
        testCooccurrenceFiles: testFiles,
        codeCooccurrenceCount: codeFiles.length,
        testCooccurrenceCount: testFiles.length,
        status: codeFiles.length && testFiles.length
          ? "SOURCE_AND_TEST_CO_OCCURRENCE_FOUND"
          : codeFiles.length
            ? "SOURCE_CO_OCCURRENCE_ONLY"
            : testFiles.length
              ? "TEST_CO_OCCURRENCE_ONLY"
              : "NO_CO_OCCURRENCE_FOUND",
      },
    };
  });
  const documentedStateSet = new Set(documentedStates);
  return {
    key: definition.key,
    prismaEnum: definition.enumName,
    coverage: documented?.coverage ?? "NO_DOCUMENTED_GRAPH",
    documentedStates: stateEvidence,
    transitions,
    sourceStatusWrites: sourceWrites,
    prismaEnumStatesNotInDocumentedGraph: enumValues.filter(value => !documentedStateSet.has(value)),
    documentedStatesMissingFromPrismaEnum: stateEvidence
      .filter(item => !item.presentInPrismaEnum && item.kind === "PERSISTED_STATE_CANDIDATE")
      .map(item => item.state),
    counts: {
      documentedStates: stateEvidence.length,
      statesPresentInPrismaEnum: stateEvidence.filter(item => item.presentInPrismaEnum).length,
      persistedStatesMissingFromPrismaEnum: stateEvidence.filter(item => !item.presentInPrismaEnum && item.kind === "PERSISTED_STATE_CANDIDATE").length,
      statesWithoutSourceReferences: stateEvidence.filter(item => item.sourceReferenceFileCount === 0).length,
      statesWithoutTestReferences: stateEvidence.filter(item => item.testReferenceFileCount === 0).length,
      documentedTransitions: transitions.length,
      transitionsWithExactSourceStatusWrites: transitions.filter(item => item.evidence.sourceStatusWrite.status === "EXACT_SOURCE_STATUS_WRITE_FOUND").length,
      transitionsWithDynamicSourceStatusWrites: transitions.filter(item => item.evidence.sourceStatusWrite.status === "DYNAMIC_SOURCE_STATUS_WRITE_FOUND").length,
      sourceStatusWriteSites: sourceWrites.length,
      transitionsWithSourceAndTestCooccurrence: transitions.filter(item => item.evidence.status === "SOURCE_AND_TEST_CO_OCCURRENCE_FOUND").length,
      transitionsWithNoCooccurrence: transitions.filter(item => item.evidence.status === "NO_CO_OCCURRENCE_FOUND").length,
    },
  };
}
const MODULE_TO_LIFECYCLE = new Map([
  ["parcels", "parcelBooking"],
  ["cancellations", "parcelBooking"],
  ["payments", "parcelBooking"],
  ["rides", "rideBooking"],
  ["assignments", "driverAssignment"],
  ["delivery-legs", "deliveryLeg"],
]);
function crossSystemEdges(authorization) {
  if (authorization?.reportType !== "LOGISTIC_HUB_CROSS_SYSTEM_AUTHORIZATION_TOPOLOGY") return [];
  return (authorization.graph?.nodes ?? [])
    .filter(node => node.type === "backend-endpoint")
    .flatMap(endpoint => {
      const lifecycle = MODULE_TO_LIFECYCLE.get(endpoint.module);
      return lifecycle ? [{
        from: endpoint.id,
        to: "lifecycle:" + lifecycle,
        type: "backend-endpoint-participates-in-lifecycle",
        evidence: "Backend route module ownership mapping; review for shared/cross-module handlers.",
      }] : [];
    });
}
export function analyzeCrossSystemLifecycle({ workflow, schema, files, authorization = null, versions = {} }) {
  if (workflow?.reportType !== "LOGISTIC_HUB_WORKFLOW_AND_STATE_MACHINE_TOPOLOGY") {
    throw new Error("Workflow topology report has an unexpected reportType.");
  }
  const enums = parsePrismaEnums(schema);
  const lifecycles = LIFECYCLE_DEFINITIONS.map(definition =>
    lifecycleFor(definition, workflow.stateMachines?.[definition.key], enums, files));
  const enumFieldUsage = parsePrismaEnumFieldUsage(schema, enums);
  const unmodeledStatusEnums = [...enums.entries()]
    .filter(([name]) => /(?:Status|State)$/.test(name) && !LIFECYCLE_DEFINITIONS.some(definition => definition.enumName === name))
    .map(([name, values]) => {
      const modelFields = enumFieldUsage.filter(field => field.enumName === name);
      const sourceWriteSites = modelFields.flatMap(field => files
        .filter(file => file.layer === "source")
        .flatMap(file => extractPrismaStatusWrites(file.content, file.path, field.field))
        .filter(write => write.delegate === field.delegate));
      return {
        enumName: name,
        values,
        modelFields,
        sourceWriteSites,
        candidate: "REVIEW_LIFECYCLE_SCOPE",
      };
    });
  const graphNodes = [];
  const graphEdges = [];
  for (const lifecycle of lifecycles) {
    const lifecycleId = "lifecycle:" + lifecycle.key;
    graphNodes.push({ id: lifecycleId, type: "lifecycle", key: lifecycle.key, prismaEnum: lifecycle.prismaEnum });
    for (const state of lifecycle.documentedStates) {
      const stateId = lifecycleId + ":state:" + state.state;
      graphNodes.push({ id: stateId, type: "lifecycle-state", lifecycle: lifecycle.key, state: state.state, presentInPrismaEnum: state.presentInPrismaEnum });
      graphEdges.push({ from: lifecycleId, to: stateId, type: "lifecycle-has-documented-state" });
    }
    for (const transition of lifecycle.transitions) {
      graphEdges.push({
        from: lifecycleId + ":state:" + transition.from,
        to: lifecycleId + ":state:" + transition.to,
        type: "documented-state-transition",
        actor: transition.actor,
        guard: transition.guard,
        evidenceStatus: transition.evidence.status,
      });
    }
  }
  const frontendBackendEdges = crossSystemEdges(authorization);
  graphEdges.push(...frontendBackendEdges);
  if (authorization?.graph?.nodes) {
    for (const node of authorization.graph.nodes.filter(item => ["frontend-route", "frontend-api-call", "backend-endpoint"].includes(item.type))) {
      graphNodes.push({ ...node });
    }
    graphEdges.push(...(authorization.graph.edges ?? []));
  }
  return {
    reportType: "LOGISTIC_HUB_CROSS_SYSTEM_LIFECYCLE_TOPOLOGY",
    schemaVersion: 1,
    versions: {
      backend: versions.backend ?? null,
      operationalFrontend: versions.operationalFrontend ?? authorization?.versions?.operationalFrontend ?? null,
      customerFrontend: versions.customerFrontend ?? authorization?.versions?.customerFrontend ?? null,
    },
    source: "Documented workflow graph reconciled with Prisma enum declarations, direct Prisma status-write evidence, source/test token evidence and optional frontend-route-to-backend-endpoint authorization topology.",
    lifecycles,
    unmodeledStatusEnums,
    graph: { nodes: graphNodes, edges: graphEdges },
    counts: {
      modeledLifecycles: lifecycles.length,
      documentedStates: lifecycles.reduce((sum, item) => sum + item.counts.documentedStates, 0),
      persistedStatesMissingFromPrismaEnum: lifecycles.reduce((sum, item) => sum + item.counts.persistedStatesMissingFromPrismaEnum, 0),
      statesWithoutSourceReferences: lifecycles.reduce((sum, item) => sum + item.counts.statesWithoutSourceReferences, 0),
      statesWithoutTestReferences: lifecycles.reduce((sum, item) => sum + item.counts.statesWithoutTestReferences, 0),
      documentedTransitions: lifecycles.reduce((sum, item) => sum + item.counts.documentedTransitions, 0),
      transitionsWithExactSourceStatusWrites: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithExactSourceStatusWrites, 0),
      transitionsWithDynamicSourceStatusWrites: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithDynamicSourceStatusWrites, 0),
      sourceStatusWriteSites: lifecycles.reduce((sum, item) => sum + item.counts.sourceStatusWriteSites, 0),
      transitionsWithSourceAndTestCooccurrence: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithSourceAndTestCooccurrence, 0),
      transitionsWithNoCooccurrence: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithNoCooccurrence, 0),
      unmodeledStatusEnums: unmodeledStatusEnums.length,
      unmodeledStatusEnumModelFields: unmodeledStatusEnums.reduce((sum, item) => sum + item.modelFields.length, 0),
      unmodeledStatusEnumSourceWriteSites: unmodeledStatusEnums.reduce((sum, item) => sum + item.sourceWriteSites.length, 0),
      frontendBackendLifecycleLinks: frontendBackendEdges.length,
    },
    interpretation: [
      "A Prisma enum member proves schema vocabulary, not that a transition is reachable or valid.",
      "Direct Prisma status-write evidence identifies a model delegate, source line, from predicate, to assignment and nearby transaction/event/guard signals; it does not prove that the transition is reachable, correctly authorized or tested under concurrency.",
      "Dynamic status assignments are reported separately and are not promoted to exact source transition matches.",
      "Source/test token co-occurrence is a search aid, not proof of an implemented transition or a test assertion for that transition.",
      "A transition is not considered implemented merely because both state names occur in one source or test file.",
      "Enum members not represented in the documented graph and status enums not yet modeled are discovery candidates, not defects.",
      "Endpoint-to-lifecycle links use route-module ownership and may miss shared services or cross-module handlers.",
      "Frontend links are present only when the optional cross-system authorization report is supplied.",
      "No source files, database records, routes, permissions or state transitions are modified by this analyzer.",
    ],
  };
}
