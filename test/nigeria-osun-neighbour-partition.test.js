import test from "node:test";
import assert from "node:assert/strict";
import { buildOsunNeighbourPartitionAudit } from "../src/modules/geography/nigeria-lga-spatial-overlay.js";

function polygon(x0, x1) {
  return { type: "Polygon", coordinates: [[[x0,0],[x1,0],[x1,1],[x0,1],[x0,0]]] };
}
function fixtures() {
  const grid3 = [], ocha = [];
  for (let i = 0; i < 30; i++) {
    grid3.push({
      type: "Feature", id: `g-${i}`,
      properties: { uniq_id: `g-${i}`, lgacode: `G${i}`, lganame: `LGA ${i}`, statename: "Osun", statecode: "OS" },
      geometry: polygon(i, i + 1),
    });
    const label = i === 0 ? "LGA 1" : i === 1 ? "LGA 0" : `LGA ${i}`;
    ocha.push({
      type: "Feature", id: `o-${i}`,
      properties: { adm2_pcode: `NG030${String(i + 1).padStart(3,"0")}`, adm2_name: label, adm1_name: "Osun", adm1_pcode: "NG030" },
      geometry: polygon(i, i + 1),
    });
  }
  const state = { type: "Feature", properties: { statename: "Osun" }, geometry: polygon(0,30) };
  const ochaState = { type: "Feature", properties: { adm1_name: "Osun" }, geometry: polygon(0,30) };
  return {
    grid3: { type: "FeatureCollection", features: grid3 },
    ocha: { type: "FeatureCollection", features: ocha },
    grid3States: { type: "FeatureCollection", features: [state] },
    ochaStates: { type: "FeatureCollection", features: [ochaState] },
  };
}

test("Osun partition audit detects cross-source overlap assigned to a differently named neighbour", () => {
  const report = buildOsunNeighbourPartitionAudit(fixtures());
  assert.equal(report.reportType, "NIGERIA_OSUN_GRID3_OCHA_NEIGHBOUR_PARTITION_AUDIT");
  assert.equal(report.counts.grid3OsunLgas, 30);
  assert.equal(report.counts.ochaOsunLgas, 30);
  assert.ok(report.crossSourceAllocation.grid3ToOcha[0].otherNameCoveragePercent > 99.9);
  assert.equal(report.sourcePartitions.grid3.pairwisePositiveAreaOverlapCount, 0);
  assert.ok(report.crossSourceStateComparison.intersectionOverUnion > 0);
  assert.ok(report.crossSourceStateComparison.intersectionOverUnion <= 1);
  assert.ok(report.crossSourceSummary.grid3ToOcha.medianSameNameCoveragePercent > 0);
  assert.equal(report.sourcePartitions.ocha.pairwisePositiveAreaOverlapCount, 0);
  assert.ok(report.sourcePartitions.grid3.stateMinusLgaUnionAreaKm2 < 1e-8);
  assert.equal(report.safety.mappingsApproved, false);
});

test("Osun partition audit fails closed for incomplete source feature counts", () => {
  const input = fixtures();
  input.ocha.features.pop();
  assert.throws(() => buildOsunNeighbourPartitionAudit(input), /exactly 30 Osun LGA features/);
});


test("Osun comparison treats known punctuation and spelling variants as same-name leads", () => {
  const input = fixtures();
  input.ocha.features[2].properties.adm2_name = "LGA-2";
  const report = buildOsunNeighbourPartitionAudit(input);
  const row = report.crossSourceAllocation.grid3ToOcha.find(item => item.lga === "LGA 2");
  assert.ok(row);
  assert.ok(row.sameNameCoveragePercent > 99.9);
  assert.ok(row.otherNameCoveragePercent < 0.1);
});
