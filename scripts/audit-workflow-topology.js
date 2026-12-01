import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDirectedGraph, topologicalSort } from "../src/shared/architecture/dependency-graph.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TICK = String.fromCharCode(96);
const readDoc = relative => readFile(path.join(ROOT, "docs", relative), "utf8");

function normalizeEndpoint(value) {
  const text = value.trim();
  if (/^[A-Z][A-Z0-9_]*$/.test(text)) return text;
  if (text.startsWith("External integration quote selected")) return "EXTERNAL_INTEGRATION_QUOTE_VERIFIED";
  if (text === "Any eligible pre-pickup state") return "ELIGIBLE_PRE_PICKUP_STATE";
  if (text === "Eligible nonterminal state") return "ELIGIBLE_NONTERMINAL_STATE";
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function endpointKind(state) {
  if (state === "EXTERNAL_INTEGRATION_QUOTE_VERIFIED") return "ENTRY_CONDITION";
  if (state.startsWith("ELIGIBLE_")) return "POLICY_SELECTOR";
  return "PERSISTED_STATE";
}

function parseTransitionTable(source) {
  const lines = source.split("\n");
  const headerIndex = lines.findIndex(line => line.trim() === "| From | To | Actor | Guard |");
  if (headerIndex < 0) throw new Error("Parcel booking transition table not found.");
  const transitions = [];
  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith("|")) break;
    const cells = line.split("|").slice(1, -1).map(value => value.trim());
    if (cells.length !== 4 || cells.every(value => /^-+$/.test(value))) continue;
    const from = normalizeEndpoint(cells[0]);
    const to = normalizeEndpoint(cells[1]);
    transitions.push({
      from,
      to,
      fromKind: endpointKind(from),
      toKind: endpointKind(to),
      actor: cells[2],
      guard: cells[3],
      sourceSection: "Parcel booking state machine",
    });
  }
  return transitions;
}

function firstBacktickSequence(section, label, requireArrow = false) {
  let cursor = 0;
  while (cursor < section.length) {
    const start = section.indexOf(TICK, cursor);
    const end = start < 0 ? -1 : section.indexOf(TICK, start + 1);
    if (start < 0 || end < 0) break;
    const value = section.slice(start + 1, end);
    if (!requireArrow || value.includes("→")) return value;
    cursor = end + 1;
  }
  throw new Error("Documented lifecycle sequence not found: " + label);
}

function parseArrowSequence(section, label) {
  const states = firstBacktickSequence(section, label, true).split("→").map(value => normalizeEndpoint(value));
  return states.slice(1).map((to, index) => ({
    from: states[index],
    to,
    actor: "Documented lifecycle sequence",
    guard: "See source policy",
    sourceSection: label,
  }));
}

function graphForTransitions(transitions, coverage) {
  const states = [...new Set(transitions.flatMap(item => [item.from, item.to]))].sort();
  const graph = buildDirectedGraph({
    nodes: states.map(id => ({ id })),
    edges: transitions.map(item => ({ from: item.from, to: item.to })),
  });
  const ordering = topologicalSort(graph);
  return {
    coverage,
    states,
    transitions,
    graph: {
      acyclic: ordering.acyclic,
      topologicalOrder: ordering.order,
      blockedStates: ordering.blockedNodes,
      stronglyConnectedComponents: ordering.cycles,
    },
  };
}

const [stateMachinesDoc, assignmentDoc, zoneDoc] = await Promise.all([
  readDoc("state-machines-and-matching.md"),
  readDoc("driver-assignment-lifecycle-policy.md"),
  readDoc("geo-09-controlled-operational-zone-activation.md"),
]);
if (!zoneDoc.includes("Parcel corridor tariffs remain independently configured") ||
    !zoneDoc.includes("Serializable transaction")) {
  throw new Error("GEO-09 activation policy evidence is missing or changed; review the prerequisite graph.");
}
const deliveryLegSectionStart = stateMachinesDoc.indexOf("## 1B. Parcel delivery-leg lifecycle");
const deliveryLegSectionEnd = stateMachinesDoc.indexOf("\n## ", deliveryLegSectionStart + 5);
const deliveryLegSection = stateMachinesDoc.slice(deliveryLegSectionStart, deliveryLegSectionEnd > 0 ? deliveryLegSectionEnd : undefined);
for (const state of ["AWAITING_PAYMENT", "ASSIGNED", "PICKUP_VERIFICATION_PENDING", "IN_TRANSIT", "DELIVERY_VERIFICATION_PENDING", "COMPLETED", "PLANNED", "READY_FOR_ASSIGNMENT"]) {
  if (!deliveryLegSection.includes(state)) throw new Error("Delivery-leg lifecycle evidence is missing state: " + state);
}

const parcelBooking = graphForTransitions(parseTransitionTable(stateMachinesDoc), "DOCUMENTED_TRANSITION_TABLE");

const rideSectionStart = stateMachinesDoc.indexOf("## 2. Ride lifecycle");
const rideSectionEnd = stateMachinesDoc.indexOf("\n## ", rideSectionStart + 5);
const rideSection = stateMachinesDoc.slice(rideSectionStart, rideSectionEnd > 0 ? rideSectionEnd : undefined);
const rideBooking = graphForTransitions(parseArrowSequence(rideSection, "Ride lifecycle"), "DOCUMENTED_HAPPY_PATH");

const assignmentHeading = "Driver actions are an ordered state machine:";
const assignmentStart = assignmentDoc.indexOf(assignmentHeading);
if (assignmentStart < 0) throw new Error("Driver assignment lifecycle sequence not found.");
const assignmentSequence = firstBacktickSequence(assignmentDoc.slice(assignmentStart), "Driver assignment lifecycle");
const assignmentStates = assignmentSequence.split("→").map(value => normalizeEndpoint(value));
const assignmentTransitions = assignmentStates.slice(1).map((to, index) => ({
  from: assignmentStates[index],
  to,
  actor: "Driver/server",
  guard: "Ordered transition; see driver assignment lifecycle policy",
  sourceSection: "Driver assignment lifecycle",
}));
const driverAssignment = graphForTransitions(assignmentTransitions, "DOCUMENTED_ORDERED_PATH");

const deliveryLegTransitions = [
  { from: "AWAITING_PAYMENT", to: "ASSIGNED", actor: "Server/provider verification", guard: "Payment success and assignment activation commit atomically", sourceSection: "Parcel delivery-leg lifecycle" },
  { from: "ASSIGNED", to: "PICKUP_VERIFICATION_PENDING", actor: "Driver/server", guard: "Assigned driver reports arrival at pickup", sourceSection: "Parcel delivery-leg lifecycle" },
  { from: "PICKUP_VERIFICATION_PENDING", to: "IN_TRANSIT", actor: "Server", guard: "Valid one-time pickup code", sourceSection: "Parcel delivery-leg lifecycle" },
  { from: "IN_TRANSIT", to: "DELIVERY_VERIFICATION_PENDING", actor: "Driver/server", guard: "Driver reports arrival at destination", sourceSection: "Parcel delivery-leg lifecycle" },
  { from: "DELIVERY_VERIFICATION_PENDING", to: "COMPLETED", actor: "Server", guard: "Valid recipient delivery code", sourceSection: "Parcel delivery-leg lifecycle" },
  { from: "PLANNED", to: "READY_FOR_ASSIGNMENT", actor: "Server", guard: "Preceding delivery leg handover/completion is verified", sourceSection: "Multi-leg route planning" },
];
const deliveryLeg = graphForTransitions(deliveryLegTransitions, "DOCUMENTED_DIRECT_AND_MULTI_LEG_PATH");

function serviceZoneActivation(includeNonParcelPricing) {
  const nodes = [
    "ZONE_CREATED_INACTIVE",
    "BOUNDARY_VALIDATED",
    "SERVICE_AVAILABILITY_CONFIGURED",
    ...(includeNonParcelPricing ? ["NON_PARCEL_PRICING_CONFIGURED"] : []),
    "ADMIN_ACTIVATION_REQUESTED",
    "READINESS_REVALIDATED",
    "ZONE_ACTIVE",
  ];
  const edges = [
    { from: "ZONE_CREATED_INACTIVE", to: "BOUNDARY_VALIDATED", condition: "Zone metadata exists; boundary is configured and valid." },
    { from: "ZONE_CREATED_INACTIVE", to: "SERVICE_AVAILABILITY_CONFIGURED", condition: "At least one enabled service has an effective availability window." },
    { from: "BOUNDARY_VALIDATED", to: "READINESS_REVALIDATED", condition: "The full service-zone boundary passes containment and overlap rules." },
    { from: "SERVICE_AVAILABILITY_CONFIGURED", to: "READINESS_REVALIDATED", condition: "Service availability is rechecked at mutation time." },
    { from: "ADMIN_ACTIVATION_REQUESTED", to: "READINESS_REVALIDATED", condition: "An authenticated ADMIN explicitly requests activation." },
    { from: "READINESS_REVALIDATED", to: "ZONE_ACTIVE", condition: "Readiness passes; status and immutable audit event commit in one Serializable transaction." },
  ];
  if (includeNonParcelPricing) edges.push({
    from: "NON_PARCEL_PRICING_CONFIGURED",
    to: "READINESS_REVALIDATED",
    condition: "Effective pricing is required for enabled non-parcel services.",
  });
  const graph = buildDirectedGraph({ nodes: nodes.map(id => ({ id })), edges: edges.map(({ from, to }) => ({ from, to })) });
  const ordering = topologicalSort(graph);
  return {
    states: nodes,
    edges,
    acyclic: ordering.acyclic,
    topologicalOrder: ordering.order,
    blockedStates: ordering.blockedNodes,
    stronglyConnectedComponents: ordering.cycles,
  };
}

const parcelActivation = serviceZoneActivation(false);
const nonParcelActivation = serviceZoneActivation(true);
const report = {
  reportType: "LOGISTIC_HUB_WORKFLOW_AND_STATE_MACHINE_TOPOLOGY",
  schemaVersion: 1,
  sourceDocuments: [
    "docs/state-machines-and-matching.md",
    "docs/driver-assignment-lifecycle-policy.md",
    "docs/geo-09-controlled-operational-zone-activation.md",
  ],
  stateMachines: { parcelBooking, rideBooking, driverAssignment, deliveryLeg },
  prerequisiteDags: {
    serviceZoneActivationParcel: parcelActivation,
    serviceZoneActivationNonParcel: nonParcelActivation,
  },
  interpretation: [
    "State machines are directed transition graphs and may legitimately contain cycles; strongly connected components expose retry/return paths.",
    "Topological sorting is appropriate for acyclic prerequisite graphs, not as a required ordering for cyclic state machines.",
    "Parcel booking, ride booking, delivery leg and driver assignment are separate lifecycles; their states must not be collapsed into one universal status.",
    "The service-zone activation graphs model documented prerequisites. Parcel corridor tariffs are deliberately excluded from the parcel zone activation DAG; non-parcel pricing is conditional.",
    "These graphs are parsed from policy/design documentation and are not proof that every transition is implemented or currently enabled in production.",
    "Payment, cancellation, refund, dispute, partner settlement, hub custody and external integration lifecycles require their own source-backed graphs in subsequent layers.",
  ],
  counts: {
    stateMachines: 4,
    parcelBookingTransitions: parcelBooking.transitions.length,
    rideBookingTransitions: rideBooking.transitions.length,
    driverAssignmentTransitions: driverAssignment.transitions.length,
    deliveryLegTransitions: deliveryLeg.transitions.length,
    parcelActivationPrerequisites: parcelActivation.edges.length,
    nonParcelActivationPrerequisites: nonParcelActivation.edges.length,
  },
};

const format = process.argv.find(arg => arg.startsWith("--format="))?.split("=")[1] ?? "json";
if (format === "summary") {
  process.stdout.write([
    "Documented state machines: " + report.counts.stateMachines,
    "Parcel booking transitions: " + report.counts.parcelBookingTransitions,
    "Ride booking transitions: " + report.counts.rideBookingTransitions,
    "Driver assignment transitions: " + report.counts.driverAssignmentTransitions,
    "Delivery-leg transitions: " + report.counts.deliveryLegTransitions,
    "Parcel service-zone activation DAG acyclic: " + parcelActivation.acyclic,
    "Non-parcel service-zone activation DAG acyclic: " + nonParcelActivation.acyclic,
    "Parcel booking state-machine SCCs: " + parcelBooking.graph.stronglyConnectedComponents.length,
  ].join("\n") + "\n");
} else {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
