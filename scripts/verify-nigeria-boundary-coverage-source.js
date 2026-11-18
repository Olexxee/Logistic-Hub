import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { downloadNigeriaBoundaryReferenceData } from "./download-nigeria-boundaries.js";
import { prepareNigeriaBoundaryImport } from "../src/modules/geography/nigeria-boundary-import.js";
import { buildNigeriaBoundaryCoverageReport } from "../src/modules/geography/nigeria-boundary-coverage.js";

const outputDir = await mkdtemp(resolve(tmpdir(), "logistic-hub-grid3-coverage-"));
try {
  const manifest = await downloadNigeriaBoundaryReferenceData({ outputDir });
  const [statesRaw, lgasRaw] = await Promise.all([
    readFile(resolve(outputDir, manifest.files.states.filename), "utf8"),
    readFile(resolve(outputDir, manifest.files.lgas.filename), "utf8"),
  ]);
  const prepared = prepareNigeriaBoundaryImport({ statesRaw, lgasRaw, manifest });
  const report = buildNigeriaBoundaryCoverageReport({ dataset: prepared.dataset, features: prepared.features });
  console.log(JSON.stringify({
    outcome: report.outcome,
    sourceVersion: report.dataset?.sourceVersion,
    counts: report.counts,
    findings: report.findings.slice(0, 20),
    gapCandidateStates: report.states
      .filter((state) => state.sampledCoverage?.uncovered > 0)
      .map((state) => ({
        stateSourceCode: state.sourceCode,
        stateName: state.sourceName,
        uncoveredSampleCount: state.sampledCoverage.uncovered,
        reportedCandidateCoordinates: state.sampledCoverage.gapCandidates,
        coordinatesTruncated: state.sampledCoverage.gapCandidatesTruncated,
      })),
    readOnly: report.scope.readOnly,
    databaseMutationPerformed: report.scope.databaseMutationPerformed,
    canonicalRecordsModified: report.scope.canonicalRecordsModified,
    serviceZonesModified: report.scope.serviceZonesModified,
    coverageCertified: report.scope.coverageCertified,
  }, null, 2));
  assert.equal(report.counts.states, 37);
  assert.equal(report.counts.lgas, 774);
  assert.equal(report.counts.unverifiedStates, 0, "Every state must complete overlap and sample diagnostics");
  assert.equal(report.scope.readOnly, true);
  assert.equal(report.scope.databaseMutationPerformed, false);
  assert.equal(report.scope.canonicalRecordsModified, false);
  assert.equal(report.scope.serviceZonesModified, false);
  assert.equal(report.scope.coverageCertified, false, "Sampling must never be represented as exact coverage certification");
} finally {
  await rm(outputDir, { recursive: true, force: true });
}
