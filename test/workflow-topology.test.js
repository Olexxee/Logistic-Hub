import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("workflow topology separates cyclic state machines from acyclic activation prerequisites", () => {
  const output = execFileSync(process.execPath, ["scripts/audit-workflow-topology.js"], { cwd: ROOT, encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.reportType, "LOGISTIC_HUB_WORKFLOW_AND_STATE_MACHINE_TOPOLOGY");
  assert.equal(report.stateMachines.parcelBooking.coverage, "DOCUMENTED_TRANSITION_TABLE");
  assert.equal(report.stateMachines.rideBooking.coverage, "DOCUMENTED_HAPPY_PATH");
  assert.ok(report.stateMachines.parcelBooking.transitions.some(item => item.fromKind === "ENTRY_CONDITION"));
  assert.ok(report.stateMachines.parcelBooking.transitions.some(item => item.fromKind === "POLICY_SELECTOR"));
  assert.ok(report.stateMachines.parcelBooking.states.includes("MATCHING"));
  assert.ok(report.stateMachines.parcelBooking.graph.stronglyConnectedComponents.some(component =>
    component.includes("MATCHING") && component.includes("AWAITING_CUSTOMER_ACCEPTANCE")));
  assert.ok(report.stateMachines.rideBooking.states.includes("TRIP_IN_PROGRESS"));
  assert.ok(report.stateMachines.driverAssignment.states.includes("ARRIVED_AT_PICKUP"));
  assert.ok(report.stateMachines.deliveryLeg.states.includes("PICKUP_VERIFICATION_PENDING"));
  assert.ok(report.prerequisiteDags.serviceZoneActivationParcel.acyclic);
  assert.ok(report.prerequisiteDags.serviceZoneActivationNonParcel.acyclic);
  assert.ok(!report.prerequisiteDags.serviceZoneActivationParcel.states.includes("NON_PARCEL_PRICING_CONFIGURED"));
  assert.ok(report.prerequisiteDags.serviceZoneActivationNonParcel.states.includes("NON_PARCEL_PRICING_CONFIGURED"));
});
