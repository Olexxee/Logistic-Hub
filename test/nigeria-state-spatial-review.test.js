import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNigeriaStateSpatialReviewDossier,
  NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED,
  renderNigeriaStateSpatialReviewDossierMarkdown,
} from "../src/modules/geography/nigeria-state-spatial-review.js";

const names = [
  "Cross River", "Fct", "Ogun", "Oyo", "Sokoto", "Zamfara", "Lagos", "Akwa Ibom",
  "Bayelsa", "Ondo", "Delta", "Rivers", "Kwara", "Kogi", "Benue", "Borno", "Katsina",
  "Plateau", "Edo", "Jigawa", "Anambra", "Kano", "Nasarawa", "Kebbi", "Imo", "Gombe",
  "Adamawa", "Yobe", "Abia", "Ekiti", "Osun", "Bauchi", "Niger", "Kaduna", "Enugu",
  "Taraba", "Ebonyi",
];
const testSha = "test-audit-sha256";
const grid3Key = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const ochaKey = "OCHA_NGA_COD_AB_V01";

function registerFixture() {
  return {
    reportType: "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER",
    schemaVersion: 1,
    safety: {
      databaseMutationPerformed: false, canonicalRecordsModified: false, serviceZonesModified: false,
      mappingsPersisted: false, mappingsApproved: false, identityVerified: false, approvalGranted: false,
    },
    entries: names.map((name, index) => {
      const ochaName = name === "Fct" ? "Federal Capital Territory" : name;
      const iou = 0.92 + index * 0.002;
      return {
        schemaVersion: 1, level: "STATE", classification: "EXACT_NAME_AND_HIERARCHY",
        source: { datasetKey: grid3Key, featureId: String(1000 + index), code: "G" + index, name },
        corroboratingSource: { datasetKey: ochaKey, featureId: String(2000 + index), code: "O" + index, name: ochaName },
        canonical: { stateId: "canonical-" + index, stateName: ochaName, stateCode: "NG-" + index },
        nameVariants: [],
        spatialAssessment: { status: "CONSISTENT", overlapRatio: iou, metric: "INTERSECTION_OVER_UNION" },
        evidence: Array.from({ length: 5 }, (_, evidenceIndex) => ({
          title: "Identity evidence " + evidenceIndex, publisher: "Publisher " + evidenceIndex,
          url: "https://example.org/evidence/" + index + "/" + evidenceIndex,
          evidenceType: "SOURCE_DATASET_METADATA", supports: ["IDENTITY"],
          relevanceRationale: "Supports administrative identity only.",
        })),
        decision: { status: "PENDING", reviewerUserId: null, reviewedAt: null, rationale: null },
        researchNotes: { stateEvidencePackage: { version: 1, approvalGranted: false } },
      };
    }),
  };
}

function auditFixture() {
  return {
    reportType: "GRID3_OCHA_NIGERIA_SPATIAL_RECONCILIATION_AUDIT",
    generatedAt: "2026-11-22",
    method: { inputCrs: "EPSG:4326", analysisCrs: "EPSG:6933", areaMethod: "Equal-area projected planar intersections" },
    sources: {
      grid3: {
        dataset: "GRID3 Nigeria Operational Administrative Boundaries",
        retrievedAt: "2026-11-18T05:47:04.378Z",
        stateManifestSha256: NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.sourceHashes.grid3StateManifest,
        lgaManifestSha256: NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.sourceHashes.grid3LgaManifest,
        stateDataLastEditUtc: "2022-12-15T13:19:45.759Z", lgaDataLastEditUtc: "2024-04-30T18:24:14.609Z",
      },
      ocha: {
        dataset: "Nigeria Subnational Administrative Boundaries (COD-AB), version 01",
        retrievedAt: "2026-11-22T16:09:27.077Z", sourceLayerVersion: "2019-04-17",
        sourceBoundaryValidityDate: "2019-04-17", sourceReviewDate: "2025-10-30",
        stateRawSha256: NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.sourceHashes.ochaStateRaw,
        lgaRawSha256: NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.sourceHashes.ochaLgaRaw,
        sourceAttribution: "OSGOF, eHealth Africa, United Nations Cartographic Section",
      },
    },
    stateComparison: {
      matchedPairs: 37, weightedIoU: 0.96, medianIoU: 0.96, sumSymmetricDifferenceKm2: 5000,
      rows: names.map((name, index) => {
        const iou = 0.92 + index * 0.002;
        const intersection = iou * 2000 / (1 + iou);
        return {
          state: name, grid3_area_km2: 1000, ocha_area_km2: 1000, intersection_km2: intersection,
          iou, grid3_covered_pct: intersection / 10, ocha_covered_pct: intersection / 10,
          symdiff_km2: 2000 - 2 * intersection,
        };
      }),
    },
  };
}

function build(overrides = {}) {
  return buildNigeriaStateSpatialReviewDossier(overrides.register ?? registerFixture(), overrides.audit ?? auditFixture(), {
    auditSha256: overrides.auditSha256 ?? testSha, expectedAuditSha256: testSha, expectedInventory: {},
  });
}

test("builds a 37-State dossier without approving or changing decisions", () => {
  const report = build();
  assert.equal(report.counts.states, 37);
  assert.equal(report.counts.pending, 37);
  assert.equal(report.counts.identityEvidenceItems, 185);
  assert.equal(report.counts.geometryEvidenceItems, 0);
  assert.equal(report.safety.registerDecisionMutationPerformed, false);
  assert.equal(report.safety.mappingsApproved, false);
});

test("normalizes GRID3 Fct to OCHA Federal Capital Territory", () => {
  const item = build().items.find(row => row.source.grid3.name === "Fct");
  assert.equal(item.state, "Federal Capital Territory");
  assert.equal(item.source.ocha.name, "Federal Capital Territory");
});

test("prioritizes the five lowest-IoU States", () => {
  const report = build();
  assert.deepEqual(report.items.slice(0, 5).map(item => item.reviewPriority), [1, 2, 3, 4, 5]);
  assert.equal(report.items[0].spatial.iou, 0.92);
  assert.equal(report.initialReviewBatch.length, 5);
});

test("rejects a non-pinned audit digest", () => {
  assert.throws(() => build({ auditSha256: "wrong" }), /SHA-256/);
});

test("rejects source snapshot hash drift", () => {
  const audit = auditFixture();
  audit.sources.grid3.stateManifestSha256 = "different";
  assert.throws(() => build({ audit }), /snapshot hashes/);
});

test("rejects a State decision that is no longer pending", () => {
  const register = registerFixture();
  register.entries[0].decision.status = "APPROVED";
  assert.throws(() => build({ register }), /remain pending/);
});

test("rejects duplicate State rows", () => {
  const audit = auditFixture();
  audit.stateComparison.rows[1].state = audit.stateComparison.rows[0].state;
  assert.throws(() => build({ audit }), /duplicate State row/);
});

test("rejects a register IoU that differs from the pinned audit", () => {
  const register = registerFixture();
  register.entries[0].spatialAssessment.overlapRatio = 0.99;
  assert.throws(() => build({ register }), /does not match the pinned audit/);
});

test("renders source vintages and non-approval guardrails", () => {
  const markdown = renderNigeriaStateSpatialReviewDossierMarkdown(build());
  assert.match(markdown, /GRID3 State data last edited/);
  assert.match(markdown, /OCHA boundary validity/);
  assert.match(markdown, /No State decision is made by this report/);
  assert.match(markdown, /Federal Capital Territory/);
});
