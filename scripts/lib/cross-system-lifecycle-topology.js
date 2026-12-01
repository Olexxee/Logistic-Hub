const PSEUDO_STATES = new Set([
  "EXTERNAL_INTEGRATION_QUOTE_VERIFIED",
  "ELIGIBLE_PRE_PICKUP_STATE",
  "ELIGIBLE_NONTERMINAL_STATE",
]);
const LIFECYCLE_DEFINITIONS = [
  { key: "parcelBooking", enumName: "BookingStatus" },
  { key: "rideBooking", enumName: "RideStatus" },
  { key: "driverAssignment", enumName: "AssignmentStatus" },
  { key: "deliveryLeg", enumName: "DeliveryLegStatus" },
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
function lifecycleFor(definition, documented, enums, files) {
  const enumValues = enums.get(definition.enumName) ?? [];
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
  const unmodeledStatusEnums = [...enums.entries()]
    .filter(([name]) => /(?:Status|State)$/.test(name) && !LIFECYCLE_DEFINITIONS.some(definition => definition.enumName === name))
    .map(([name, values]) => ({ enumName: name, values, candidate: "REVIEW_LIFECYCLE_SCOPE" }));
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
    source: "Documented workflow graph reconciled with Prisma enum declarations, source/test token evidence and optional frontend-route-to-backend-endpoint authorization topology.",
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
      transitionsWithSourceAndTestCooccurrence: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithSourceAndTestCooccurrence, 0),
      transitionsWithNoCooccurrence: lifecycles.reduce((sum, item) => sum + item.counts.transitionsWithNoCooccurrence, 0),
      unmodeledStatusEnums: unmodeledStatusEnums.length,
      frontendBackendLifecycleLinks: frontendBackendEdges.length,
    },
    interpretation: [
      "A Prisma enum member proves schema vocabulary, not that a transition is reachable or valid.",
      "Source/test token co-occurrence is a search aid, not proof of an implemented transition or a test assertion for that transition.",
      "A transition is not considered implemented merely because both state names occur in one source or test file.",
      "Enum members not represented in the documented graph and status enums not yet modeled are discovery candidates, not defects.",
      "Endpoint-to-lifecycle links use route-module ownership and may miss shared services or cross-module handlers.",
      "Frontend links are present only when the optional cross-system authorization report is supplied.",
      "No source files, database records, routes, permissions or state transitions are modified by this analyzer.",
    ],
  };
}
