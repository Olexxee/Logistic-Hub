import test from "node:test";
import assert from "node:assert/strict";
import { buildModelOwnershipHotspots } from "../scripts/lib/model-ownership-hotspots.js";

test("ranks non-repository model writes by cross-module fan-out before call-site count", () => {
  const result = buildModelOwnershipHotspots([
    {
      model: "ParcelBooking",
      candidateRepositoryModules: ["parcels"],
      nonRepositoryUsages: [
        { module: "dispatch", layer: "SERVICE", operation: "WRITE", occurrences: 3 },
        { module: "custody", layer: "SERVICE", operation: "WRITE", occurrences: 2 },
        { module: "parcels", layer: "SERVICE", operation: "READ", occurrences: 5 },
      ],
    },
    {
      model: "Vehicle",
      candidateRepositoryModules: ["drivers"],
      nonRepositoryUsages: [
        { module: "drivers", layer: "SERVICE", operation: "WRITE", occurrences: 8 },
      ],
    },
    {
      model: "ReadOnlyModel",
      candidateRepositoryModules: ["read-only"],
      nonRepositoryUsages: [
        { module: "dispatch", layer: "SERVICE", operation: "READ", occurrences: 2 },
      ],
    },
  ]);
  assert.deepEqual(result.map(item => item.model), ["ParcelBooking", "Vehicle"]);
  assert.equal(result[0].nonRepositoryWriteUsageCount, 2);
  assert.equal(result[0].nonRepositoryWriteOccurrences, 5);
  assert.equal(result[0].nonRepositoryWriteModuleCount, 2);
  assert.deepEqual(result[0].nonRepositoryWriteLayers, { SERVICE: 2 });
  assert.equal(result[1].nonRepositoryWriteModuleCount, 1);
});
