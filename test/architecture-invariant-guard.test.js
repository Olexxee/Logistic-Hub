import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateArchitectureInvariants,
  formatArchitectureInvariantSummary,
} from "../scripts/lib/architecture-invariants.js";

test("architecture invariant gate passes when route and controller direct writes are zero", () => {
  const result = evaluateArchitectureInvariants({
    counts: { directRouteWrites: 0, directControllerWrites: 0 },
  });
  assert.equal(result.passed, true);
  assert.deepEqual(result.violations, []);
  assert.match(formatArchitectureInvariantSummary(result), /Architecture invariant gate: PASS/);
});

test("architecture invariant gate rejects route-layer Prisma writes", () => {
  const result = evaluateArchitectureInvariants({
    counts: { directRouteWrites: 1, directControllerWrites: 0 },
  });
  assert.equal(result.passed, false);
  assert.equal(result.violations[0].code, "ROUTE_LAYER_NO_DIRECT_PRISMA_WRITES");
});

test("architecture invariant gate rejects controller-layer Prisma writes", () => {
  const result = evaluateArchitectureInvariants({
    counts: { directRouteWrites: 0, directControllerWrites: 2 },
  });
  assert.equal(result.passed, false);
  assert.equal(result.violations[0].code, "CONTROLLER_LAYER_NO_DIRECT_PRISMA_WRITES");
});

test("architecture invariant gate fails closed on missing or invalid report counts", () => {
  assert.equal(evaluateArchitectureInvariants({}).passed, false);
  assert.equal(evaluateArchitectureInvariants({
    counts: { directRouteWrites: "0", directControllerWrites: 0 },
  }).passed, false);
});
