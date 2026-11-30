import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buildNigeriaBoundaryAttestationReport,
  nigeriaBoundaryAttestationReportDigest,
  nigeriaCanonicalGeographySnapshotDigest,
} from "../src/modules/geography/nigeria-boundary-attestation.js";
import {
  NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  NIGERIA_CANONICAL_SNAPSHOT_KEY,
} from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[
    [west, south], [east, south], [east, north],
    [west, north], [west, south],
  ]],
});
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const hash = value => createHash("sha256").update(stable(value)).digest("hex");

function fixture(overrides = {}) {
  const stateGeometry = polygon(3, 4, 5, 6);
  const lgaGeometry = polygon(3.5, 4.5, 4.5, 5.5);
  const dataset = {
    id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: `${"a".repeat(64)}-${"b".repeat(64)}`,
    sourceName: "GRID3 Nigeria", sourceUrl: "https://grid3.gov.ng/",
    license: "CC BY 4.0", attribution: "GRID3 / source attribution",
    retrievedAt: new Date("2026-11-21T00:00:00.000Z"),
    manifest: { files: { states: { sha256: "a".repeat(64) }, lgas: { sha256: "b".repeat(64) } } },
    verificationStatus: "PENDING",
  };
  const features = [
    { id: "state-feature", datasetId: dataset.id, level: "STATE", sourceFeatureId: "S1", sourceCode: "01", sourceName: "Source State", parentSourceCode: null, geometry: stateGeometry, geometrySha256: hash(stateGeometry), validationStatus: "STRUCTURE_VALIDATED" },
    { id: "lga-feature", datasetId: dataset.id, level: "LGA", sourceFeatureId: "L1", sourceCode: "001", sourceName: "Source LGA", parentSourceCode: "01", parentSourceName: "Source State", geometry: lgaGeometry, geometrySha256: hash(lgaGeometry), validationStatus: "STRUCTURE_VALIDATED" },
  ];
  const stateMappings = [{
    id: "state-map", datasetId: dataset.id, featureId: "state-feature",
    stateId: "state-1", canonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    reviewStatus: "APPROVED", mappingMethod: "documented-crosswalk",
    evidence: { source: "authoritative-crosswalk", canonicalSnapshot: { key: NIGERIA_CANONICAL_SNAPSHOT_KEY, digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST } },
    reviewedByUserId: "admin-1", reviewedAt: new Date("2026-11-21T00:00:00.000Z"),
  }];
  const lgaMappings = [{
    id: "lga-map", datasetId: dataset.id, featureId: "lga-feature",
    stateId: "state-1", lgaId: "lga-1", canonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    reviewStatus: "APPROVED", mappingMethod: "documented-crosswalk",
    evidence: { source: "authoritative-crosswalk", canonicalSnapshot: { key: NIGERIA_CANONICAL_SNAPSHOT_KEY, digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST } },
    reviewedByUserId: "admin-1", reviewedAt: new Date("2026-11-21T00:00:00.000Z"),
  }];
  return {
    dataset, features,
    sourceFeatures: features.map(row => ({ ...row, geometry: structuredClone(row.geometry) })),
    stateMappings, lgaMappings,
    canonicalStates: [{ id: "state-1", isActive: true }],
    canonicalLgas: [{ id: "lga-1", stateId: "state-1" }],
    expectedCanonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    expected: { states: 1, lgas: 1 },
    ...overrides,
  };
}

test("builds an attestation review candidate only from valid geometry and approved mappings", () => {
  const report = buildNigeriaBoundaryAttestationReport(fixture());
  assert.equal(report.outcome, "READY_FOR_HUMAN_ATTESTATION");
  assert.equal(report.counts.geometryValidated, 2);
  assert.equal(report.findings.length, 0);
  assert.equal(report.reviewRows.length, 2);
  assert.equal(report.reviewRows.find(row => row.level === "STATE").featureId, "state-feature");
  assert.equal(report.reviewRows.find(row => row.level === "LGA").canonicalLgaId, "lga-1");
  assert.equal(report.scope.datasetAttestationPerformed, false);
  assert.match(nigeriaBoundaryAttestationReportDigest(report), /^[0-9a-f]{64}$/);
});

test("rejects a feature when its stored geometry digest is stale", () => {
  const input = fixture();
  input.features[1].geometrySha256 = "0".repeat(64);
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.ok(report.findings.some(row => row.code === "FEATURE_GEOMETRY_HASH_MISMATCH"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects an LGA geometry extending outside its mapped parent State", () => {
  const input = fixture();
  input.features[1].geometry = polygon(4.5, 5.5, 5.5, 6.5);
  input.features[1].geometrySha256 = hash(input.features[1].geometry);
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.ok(report.findings.some(row => row.code === "LGA_GEOMETRY_OUTSIDE_PARENT_STATE"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects pending canonical identity mappings", () => {
  const input = fixture();
  input.lgaMappings[0].reviewStatus = "PENDING";
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.ok(report.findings.some(row => row.code === "IDENTITY_LGA_MAPPING_NOT_APPROVED"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("report digest is independent of report generation timestamp", () => {
  const first = buildNigeriaBoundaryAttestationReport(fixture());
  const second = { ...first, generatedAt: "2030-01-01T00:00:00.000Z" };
  assert.equal(nigeriaBoundaryAttestationReportDigest(first), nigeriaBoundaryAttestationReportDigest(second));
});

test("fails closed without throwing when a parent State geometry is invalid", () => {
  const input = fixture();
  input.features[0].geometry = null;
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some(row => row.code === "FEATURE_GEOMETRY_INVALID"));
});

test("rejects unsupported feature levels in the attested dataset", () => {
  const input = fixture();
  input.features.push({
    id: "unexpected-feature", datasetId: input.dataset.id, level: "WARD",
    sourceFeatureId: "W1", geometry: polygon(3, 4, 3.1, 4.1),
    geometrySha256: hash(polygon(3, 4, 3.1, 4.1)),
  });
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.ok(report.findings.some(row => row.code === "UNSUPPORTED_FEATURE_LEVELS"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects stored feature geometry that differs from the downloaded source release", () => {
  const input = fixture();
  input.features[1].geometry = polygon(3.6, 4.6, 4.4, 5.4);
  input.features[1].geometrySha256 = hash(input.features[1].geometry);
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.ok(report.findings.some(row => row.code === "STORED_FEATURE_DIFFERS_FROM_SOURCE_RELEASE"));
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("canonical geography snapshot digest changes when canonical identity data changes", () => {
  const canonicalStates = [{
    id: "state-1", countryId: "country-ng", country: { code: "NG" },
    code: "NG-OS", name: "Osun", isActive: true,
    lgas: [{ id: "lga-1", stateId: "state-1", code: "NG001001", name: "Ife Central" }],
  }];
  const original = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const changed = structuredClone(canonicalStates);
  changed[0].lgas[0].name = "Different LGA";
  assert.notEqual(
    nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: changed }),
    original,
  );
  const reordered = structuredClone(canonicalStates);
  reordered[0].lgas.reverse();
  assert.equal(
    nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: reordered }),
    original,
  );
});

test("inactive canonical States do not block administrative boundary attestation", () => {
  const input = fixture();
  input.canonicalStates[0].isActive = false;
  const report = buildNigeriaBoundaryAttestationReport(input);
  assert.equal(report.outcome, "READY_FOR_HUMAN_ATTESTATION");
  assert.equal(report.findings.length, 0);
});

test("canonical geography identity digest is independent of operational State activation", () => {
  const canonicalStates = [{
    id: "state-1", countryId: "country-ng", country: { code: "NG" },
    code: "NG-OS", name: "Osun", isActive: true,
    lgas: [{ id: "lga-1", stateId: "state-1", code: "NG001001", name: "Ife Central" }],
  }];
  const original = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
  const deactivated = structuredClone(canonicalStates);
  deactivated[0].isActive = false;
  assert.equal(nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: deactivated }), original);
});
