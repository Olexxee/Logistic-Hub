import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { downloadNigeriaBoundaryReferenceData } from "./download-nigeria-boundaries.js";
import { prepareNigeriaBoundaryImport } from "../src/modules/geography/nigeria-boundary-import.js";
import { buildNigeriaBoundaryHierarchyReport } from "../src/modules/geography/nigeria-boundary-hierarchy.js";

const outputDir = await mkdtemp(resolve(tmpdir(), "logistic-hub-grid3-hierarchy-"));

try {
  const manifest = await downloadNigeriaBoundaryReferenceData({ outputDir });
  const [statesRaw, lgasRaw] = await Promise.all([
    readFile(resolve(outputDir, manifest.files.states.filename), "utf8"),
    readFile(resolve(outputDir, manifest.files.lgas.filename), "utf8"),
  ]);

  const prepared = prepareNigeriaBoundaryImport({ statesRaw, lgasRaw, manifest });
  const report = buildNigeriaBoundaryHierarchyReport({
    dataset: prepared.dataset,
    features: prepared.features,
  });

  const summary = {
    outcome: report.outcome,
    sourceVersion: report.dataset?.sourceVersion,
    counts: report.counts,
    findingCount: report.findings.length,
    invalidExamples: report.features.filter((feature) => feature.status === "INVALID").slice(0, 5),
    unverifiedExamples: report.features.filter((feature) => feature.status === "UNVERIFIED").slice(0, 5),
    readOnly: report.scope.readOnly,
    databaseMutationPerformed: report.scope.databaseMutationPerformed,
    canonicalRecordsModified: report.scope.canonicalRecordsModified,
    serviceZonesModified: report.scope.serviceZonesModified,
  };
  console.log(JSON.stringify(summary, null, 2));

  assert.equal(report.outcome, "VERIFIED", "GRID3 hierarchy report must be VERIFIED");
  assert.equal(report.counts.states, 37, "Expected all 37 state polygons");
  assert.equal(report.counts.lgas, 774, "Expected all 774 LGA polygons");
  assert.equal(report.counts.valid, 774, "Every LGA must be spatially contained by its coded parent state");
  assert.equal(report.counts.invalid, 0, "No LGA may be classified INVALID");
  assert.equal(report.counts.unverified, 0, "No LGA may be left UNVERIFIED");
  assert.equal(report.findings.length, 0, "The hierarchy report must have no findings");
  assert.equal(report.scope.readOnly, true);
  assert.equal(report.scope.databaseMutationPerformed, false);
  assert.equal(report.scope.canonicalRecordsModified, false);
  assert.equal(report.scope.serviceZonesModified, false);
} finally {
  await rm(outputDir, { recursive: true, force: true });
}
