import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCrossSystemLifecycle, parsePrismaEnums } from "../scripts/lib/cross-system-lifecycle-topology.js";

const workflow = {
  reportType: "LOGISTIC_HUB_WORKFLOW_AND_STATE_MACHINE_TOPOLOGY",
  stateMachines: {
    parcelBooking: { coverage: "DOCUMENTED_TRANSITION_TABLE", states: ["DRAFT", "MATCHING", "ELIGIBLE_NONTERMINAL_STATE"], transitions: [{ from: "DRAFT", to: "MATCHING", actor: "Sender", guard: "valid" }] },
    rideBooking: { coverage: "DOCUMENTED_HAPPY_PATH", states: ["MATCHING", "TRIP_IN_PROGRESS"], transitions: [{ from: "MATCHING", to: "TRIP_IN_PROGRESS", actor: "Driver", guard: "valid" }] },
    driverAssignment: { coverage: "DOCUMENTED_ORDERED_PATH", states: ["ACCEPTED", "COMPLETED"], transitions: [{ from: "ACCEPTED", to: "COMPLETED", actor: "Driver", guard: "valid" }] },
    deliveryLeg: { coverage: "DOCUMENTED_DIRECT_AND_MULTI_LEG_PATH", states: ["PLANNED", "READY_FOR_ASSIGNMENT"], transitions: [{ from: "PLANNED", to: "READY_FOR_ASSIGNMENT", actor: "Server", guard: "handover" }] },
  },
};
const schema = \`enum BookingStatus {
  DRAFT
  MATCHING
}
enum RideStatus {
  MATCHING
  TRIP_IN_PROGRESS
}
enum AssignmentStatus {
  ACCEPTED
  COMPLETED
}
enum DeliveryLegStatus {
  PLANNED
  READY_FOR_ASSIGNMENT
}
enum PaymentStatus {
  PENDING
  SUCCEEDED
}\`;
const files = [
  { path: "src/modules/parcels/parcel-bookings.service.js", layer: "source", content: 'const next = "MATCHING";' },
  { path: "test/parcel-bookings.test.js", layer: "test", content: 'assert.equal(status, "MATCHING");' },
  { path: "src/modules/rides/ride-bookings.service.js", layer: "source", content: '"TRIP_IN_PROGRESS";' },
  { path: "test/rides.test.js", layer: "test", content: '"TRIP_IN_PROGRESS";' },
  { path: "src/modules/assignments/assignments.service.js", layer: "source", content: '"ACCEPTED"; "COMPLETED";' },
  { path: "test/assignments.test.js", layer: "test", content: '"ACCEPTED"; "COMPLETED";' },
  { path: "src/modules/delivery-legs/delivery-plan.service.js", layer: "source", content: '"PLANNED"; "READY_FOR_ASSIGNMENT";' },
  { path: "test/delivery-leg.test.js", layer: "test", content: '"PLANNED"; "READY_FOR_ASSIGNMENT";' },
];
test("parses Prisma enums and reconciles documented lifecycle states", () => {
  const enums = parsePrismaEnums(schema);
  assert.deepEqual(enums.get("BookingStatus"), ["DRAFT", "MATCHING"]);
  const report = analyzeCrossSystemLifecycle({ workflow, schema, files });
  assert.equal(report.reportType, "LOGISTIC_HUB_CROSS_SYSTEM_LIFECYCLE_TOPOLOGY");
  assert.equal(report.counts.modeledLifecycles, 4);
  assert.equal(report.counts.unmodeledStatusEnums, 1);
  assert.equal(report.lifecycles[0].documentedStatesMissingFromPrismaEnum.length, 0);
  assert.equal(report.lifecycles[0].documentedStates.find(state => state.state === "ELIGIBLE_NONTERMINAL_STATE").kind, "DOCUMENTED_SELECTOR_OR_EXTERNAL_ENTRY");
});
test("marks state-name co-occurrence as evidence only, never transition proof", () => {
  const report = analyzeCrossSystemLifecycle({ workflow, schema, files });
  assert.equal(report.lifecycles[2].transitions[0].evidence.status, "SOURCE_AND_TEST_CO_OCCURRENCE_FOUND");
  assert.ok(report.interpretation.some(line => line.includes("not proof of an implemented transition")));
});
test("links backend endpoint modules to candidate lifecycle ownership", () => {
  const authorization = {
    reportType: "LOGISTIC_HUB_CROSS_SYSTEM_AUTHORIZATION_TOPOLOGY",
    versions: { operationalFrontend: "ops", customerFrontend: "customer" },
    graph: { nodes: [{ id: "backend:GET /parcels", type: "backend-endpoint", module: "parcels" }], edges: [] },
  };
  const report = analyzeCrossSystemLifecycle({ workflow, schema, files, authorization });
  assert.equal(report.counts.frontendBackendLifecycleLinks, 1);
  assert.ok(report.graph.edges.some(edge => edge.type === "backend-endpoint-participates-in-lifecycle"));
  assert.equal(report.versions.customerFrontend, "customer");
});
test("rejects incorrect workflow report type", () => {
  assert.throws(() => analyzeCrossSystemLifecycle({ workflow: {}, schema, files }), /unexpected reportType/);
});
