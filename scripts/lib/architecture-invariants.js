const INVARIANTS = [
  {
    code: "ROUTE_LAYER_NO_DIRECT_PRISMA_WRITES",
    field: "directRouteWrites",
    description: "Route modules must not call Prisma write delegates directly.",
  },
  {
    code: "CONTROLLER_LAYER_NO_DIRECT_PRISMA_WRITES",
    field: "directControllerWrites",
    description: "Controller modules must not call Prisma write delegates directly.",
  },
];

export function evaluateArchitectureInvariants(modelOwnershipReport) {
  const counts = modelOwnershipReport?.counts;
  if (!counts || typeof counts !== "object") {
    return {
      passed: false,
      violations: [{
        code: "INVALID_MODEL_OWNERSHIP_REPORT",
        description: "A valid model-ownership report with counts is required.",
      }],
      results: [],
    };
  }

  const results = INVARIANTS.map(invariant => {
    const value = counts[invariant.field];
    const valid = Number.isInteger(value) && value >= 0;
    return {
      code: invariant.code,
      field: invariant.field,
      count: valid ? value : null,
      passed: valid && value === 0,
      description: invariant.description,
      error: valid ? null : "Expected a non-negative integer count in the model-ownership report.",
    };
  });
  const violations = results.filter(result => !result.passed).map(result => ({
    code: result.code,
    description: result.error ?? result.description,
    count: result.count,
  }));
  return { passed: violations.length === 0, results, violations };
}

export function formatArchitectureInvariantSummary(report) {
  return [
    "Architecture invariant gate: " + (report.passed ? "PASS" : "FAIL"),
    ...report.results.map(result =>
      result.code + ": " + (result.passed ? "PASS" : "FAIL") + " (count=" + result.count + ")"),
    ...(report.violations.length ? report.violations.map(item =>
      "Violation " + item.code + ": " + item.description) : []),
  ].join("\n") + "\n";
}
