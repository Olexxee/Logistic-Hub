import test from "node:test";
import assert from "node:assert/strict";
import { analyzeCrossSystemLifecycle, extractPrismaStatusWrites, parsePrismaEnumFieldUsage, parsePrismaEnums } from "../scripts/lib/cross-system-lifecycle-topology.js";

const workflow = {
  reportType: "LOGISTIC_HUB_WORKFLOW_AND_STATE_MACHINE_TOPOLOGY",
  stateMachines: {
    parcelBooking: { coverage: "DOCUMENTED_TRANSITION_TABLE", states: ["DRAFT", "MATCHING", "ELIGIBLE_NONTERMINAL_STATE"], transitions: [{ from: "DRAFT", to: "MATCHING", actor: "Sender", guard: "valid" }] },
    rideBooking: { coverage: "DOCUMENTED_HAPPY_PATH", states: ["MATCHING", "TRIP_IN_PROGRESS"], transitions: [{ from: "MATCHING", to: "TRIP_IN_PROGRESS", actor: "Driver", guard: "valid" }] },
    driverAssignment: { coverage: "DOCUMENTED_ORDERED_PATH", states: ["ACCEPTED", "COMPLETED"], transitions: [{ from: "ACCEPTED", to: "COMPLETED", actor: "Driver", guard: "valid" }] },
    deliveryLeg: { coverage: "DOCUMENTED_DIRECT_AND_MULTI_LEG_PATH", states: ["PLANNED", "READY_FOR_ASSIGNMENT"], transitions: [{ from: "PLANNED", to: "READY_FOR_ASSIGNMENT", actor: "Server", guard: "handover" }] },
  },
};
const schema = `enum BookingStatus {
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
  FAILED
}
model ParcelBooking {
  paymentStatus PaymentStatus
}`;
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

test("extracts exact Prisma status transitions with compare-and-set and transaction evidence", () => {
  const source = `
await prismaClient.$transaction(async tx => {
  await tx.driverAssignment.updateMany({
    where: { id: assignmentId, userId, status: "ACCEPTED", driverProfileId },
    data: { status: "COMPLETED" },
  });
  await tx.bookingEvent.create({ data: { eventType: "COMPLETION_VERIFIED" } });
});
`;
  const writes = extractPrismaStatusWrites(source, "src/modules/assignments/assignments.repository.js");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].delegate, "driverAssignment");
  assert.equal(writes[0].method, "updateMany");
  assert.deepEqual(writes[0].from, { kind: "STATIC", value: "ACCEPTED" });
  assert.deepEqual(writes[0].to, { kind: "STATIC", value: "COMPLETED" });
  assert.equal(writes[0].compareAndSet, true);
  assert.equal(writes[0].transactionApiInFile, true);
  assert.equal(writes[0].bookingEventWriteInFile, true);
  assert.equal(writes[0].guardSignals.ownership, true);
});

test("reports dynamic status assignment separately from exact transitions", () => {
  const writes = extractPrismaStatusWrites(
    'await tx.driverAssignment.updateMany({ where: { status: "ACCEPTED" }, data: { status: nextStatus } });',
    "src/modules/assignments/assignments.repository.js",
  );
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].to, { kind: "DYNAMIC", expression: "nextStatus" });
});

test("ignores Prisma-looking text inside comments and string literals", () => {
  const writes = extractPrismaStatusWrites(
    '// tx.driverAssignment.updateMany({ where: { status: "A" }, data: { status: "B" } });\nconst example = "tx.deliveryLeg.update({ data: { status: \\"COMPLETED\\" } })";',
    "src/example.js",
  );
  assert.deepEqual(writes, []);
});

test("links documented transitions to exact source status writes", () => {
  const sourceFiles = [
    ...files,
    {
      path: "src/modules/assignments/assignments.repository.js",
      layer: "source",
      content: 'await tx.driverAssignment.updateMany({ where: { status: "ACCEPTED" }, data: { status: "COMPLETED" } });',
    },
  ];
  const report = analyzeCrossSystemLifecycle({ workflow, schema, files: sourceFiles });
  const transition = report.lifecycles.find(item => item.key === "driverAssignment").transitions[0];
  assert.equal(transition.evidence.sourceStatusWrite.status, "EXACT_SOURCE_STATUS_WRITE_FOUND");
  assert.equal(transition.evidence.sourceStatusWrite.exactWriteCount, 1);
  assert.equal(report.counts.transitionsWithExactSourceStatusWrites, 1);
});

test("maps unmodeled Prisma status enums to their model fields and delegates", () => {
  const fields = parsePrismaEnumFieldUsage(schema);
  assert.ok(fields.some(field =>
    field.model === "ParcelBooking"
    && field.delegate === "parcelBooking"
    && field.field === "paymentStatus"
    && field.enumName === "PaymentStatus"
  ));
});

test("extracts nonstandard status field writes such as paymentStatus", () => {
  const writes = extractPrismaStatusWrites(
    'await tx.parcelBooking.updateMany({ where: { paymentStatus: "INITIALIZED" }, data: { paymentStatus: "SUCCEEDED" } });',
    "src/modules/payments/payments.repository.js",
    "paymentStatus",
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].statusField, "paymentStatus");
  assert.deepEqual(writes[0].from, { kind: "STATIC", value: "INITIALIZED" });
  assert.deepEqual(writes[0].to, { kind: "STATIC", value: "SUCCEEDED" });
});

test("unmodeled status enums include source write inventories", () => {
  const sourceFiles = [
    ...files,
    {
      path: "src/modules/payments/payments.repository.js",
      layer: "source",
      content: 'await tx.parcelBooking.updateMany({ where: { paymentStatus: "PENDING" }, data: { paymentStatus: "SUCCEEDED" } });',
    },
  ];
  const report = analyzeCrossSystemLifecycle({ workflow, schema, files: sourceFiles });
  const payment = report.unmodeledStatusEnums.find(item => item.enumName === "PaymentStatus");
  assert.equal(payment.modelFields[0].delegate, "parcelBooking");
  assert.equal(payment.modelFields[0].field, "paymentStatus");
  assert.equal(payment.sourceWriteSites.length, 1);
  assert.equal(payment.sourceWriteSites[0].statusField, "paymentStatus");
});

test("builds source-observed status graphs and reports expected cycles", () => {
  const source = [
    'await tx.parcelBooking.create({ data: { paymentStatus: "PENDING" } });',
    'await tx.parcelBooking.updateMany({ where: { paymentStatus: "PENDING" }, data: { paymentStatus: "SUCCEEDED" } });',
    'await tx.parcelBooking.updateMany({ where: { paymentStatus: "SUCCEEDED" }, data: { paymentStatus: "FAILED" } });',
    'await tx.parcelBooking.updateMany({ where: { paymentStatus: "FAILED" }, data: { paymentStatus: "PENDING" } });',
  ].join("\n");
  const report = analyzeCrossSystemLifecycle({
    workflow,
    schema,
    files: [...files, { path: "src/modules/payments/payments.repository.js", layer: "source", content: source }],
  });
  const payment = report.unmodeledStatusEnums.find(item => item.enumName === "PaymentStatus");
  const field = payment.modelFields.find(item => item.delegate === "parcelBooking" && item.field === "paymentStatus");
  assert.equal(field.sourceObservedTransitions.length, 3);
  assert.equal(field.initialStateWrites.length, 1);
  assert.equal(field.cyclicComponents.length, 1);
  assert.deepEqual(new Set(field.cyclicComponents[0]), new Set(["FAILED", "PENDING", "SUCCEEDED"]));
  assert.ok(report.graph.edges.some(edge =>
    edge.type === "source-observed-status-transition"
    && edge.from.includes("paymentStatus:state:PENDING")
    && edge.to.includes("paymentStatus:state:SUCCEEDED")
  ));
});
