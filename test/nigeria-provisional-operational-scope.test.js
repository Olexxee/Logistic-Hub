import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import {
  NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  NIGERIA_PROVISIONAL_SOURCE_VERSION,
  prepareNigeriaAdministrativeBoundaries,
  resolveNigeriaAdministrativePoint,
} from "../src/modules/geography/nigeria-administrative-coordinate-resolution.js";

const stableStringify = value => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometryHash = geometry => createHash("sha256").update(stableStringify(geometry)).digest("hex");
const polygon = (west, south, east, north) => ({
  type: "Polygon",
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});
const canonicalState = {
  id: "osun-state", countryId: "nigeria", country: { code: "NG" },
  code: "NG-OS", name: "Osun", lgas: [],
};
for (let i = 1; i <= 30; i += 1) {
  const code = `NG030${String(i).padStart(3, "0")}`;
  canonicalState.lgas.push({ id: `osun-lga-${i}`, stateId: canonicalState.id, code, name: `Osun LGA ${i}` });
}
const canonicalStates = [canonicalState];
const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
const dataset = {
  id: "grid3-pending", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION, verificationStatus: "PENDING",
  verifiedAt: null, verificationReportSha256: null, verificationCanonicalSnapshotDigest: null,
};
const stateFeature = {
  id: "source-osun", datasetId: dataset.id, level: "STATE", sourceFeatureId: "1156",
  sourceName: "Osun", sourceCode: "OS", validationStatus: "STRUCTURE_VALIDATED",
  geometry: polygon(0, 0, 10, 10),
};
stateFeature.geometrySha256 = geometryHash(stateFeature.geometry);
const stateMapping = {
  id: "state-map", datasetId: dataset.id, featureId: stateFeature.id, stateId: canonicalState.id,
  reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
  canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
  evidence: { provisionalOperationalUse: true, crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256 },
};
const lgaFeatures = [];
const lgaMappings = [];
for (let i = 1; i <= 30; i += 1) {
  const column = (i - 1) % 6;
  const row = Math.floor((i - 1) / 6);
  const id = `source-lga-${i}`;
  const code = `300${String(i).padStart(2, "0")}`;
  const feature = {
    id, datasetId: dataset.id, level: "LGA", sourceFeatureId: String(28100 + i),
    sourceName: `Osun LGA ${i}`, sourceCode: code, parentSourceCode: "OS", parentSourceName: "Osun",
    validationStatus: "STRUCTURE_VALIDATED",
    geometry: polygon(column * 1.5 + 0.1, row * 1.5 + 0.1, column * 1.5 + 1.1, row * 1.5 + 1.1),
  };
  feature.geometrySha256 = geometryHash(feature.geometry);
  lgaFeatures.push(feature);
  lgaMappings.push({
    id: `lga-map-${i}`, datasetId: dataset.id, featureId: id,
    stateId: canonicalState.id, lgaId: canonicalState.lgas[i - 1].id,
    reviewStatus: "PENDING", mappingMethod: "PROVISIONAL_CROSSWALK_V1",
    canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    evidence: { provisionalOperationalUse: true, crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256 },
  });
}
const operationalScope = {
  id: "osun-scope", datasetId: dataset.id, stateId: canonicalState.id, status: "ENABLED",
  crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  canonicalSnapshotDigest, expectedLgaCount: 30,
};
const fixture = (overrides = {}) => ({
  dataset, features: [stateFeature, ...lgaFeatures], stateMappings: [stateMapping],
  lgaMappings, canonicalStates, operationalScopes: [operationalScope],
  expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
  ...overrides,
});

test("resolves only the 30 Osun LGAs from an explicitly enabled pending provisional scope", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture());
  assert.equal(prepared.status, "ready");
  assert.equal(prepared.operationalMode, "PROVISIONAL_SCOPED");
  assert.equal(prepared.states.length, 1);
  assert.equal(prepared.lgas.length, 30);
  const resolved = resolveNigeriaAdministrativePoint(prepared, { longitude: 0.5, latitude: 0.5 });
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.stateId, "osun-state");
  assert.equal(resolved.lgaId, "osun-lga-1");
  assert.equal(resolved.operationalMode, "PROVISIONAL_SCOPED");
});

test("does not use pending mappings when no operational scope is enabled", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({ operationalScopes: [] }));
  assert.equal(prepared.status, "dataset-unverified");
  assert.equal(prepared.reason, "DATASET_VERIFICATION_REQUIRED");
});

test("rejects a provisional scope with a different crosswalk digest", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    operationalScopes: [{ ...operationalScope, crosswalkSha256: "0".repeat(64) }],
  }));
  assert.equal(prepared.reason, "PROVISIONAL_OPERATIONAL_SCOPE_STALE_OR_UNSUPPORTED");
});

test("rejects provisional mapping rows without the explicit evidence marker", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    lgaMappings: lgaMappings.map((mapping, index) => index === 0
      ? { ...mapping, evidence: { crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256 } }
      : mapping),
  }));
  assert.equal(prepared.reason, "PROVISIONAL_LGA_MAPPING_EVIDENCE_INVALID");
});

test("rejects incomplete State/LGA mapping coverage", () => {
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    features: [stateFeature, ...lgaFeatures.slice(0, 29)],
  }));
  assert.equal(prepared.reason, "PROVISIONAL_LGA_FEATURE_COUNT_MISMATCH");
});

test("rejects canonical snapshot drift for an enabled provisional scope", () => {
  const changed = structuredClone(canonicalStates);
  changed[0].name = "Osun Renamed";
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    canonicalStates: changed,
  }));
  assert.equal(prepared.reason, "PROVISIONAL_OPERATIONAL_SCOPE_STALE_OR_UNSUPPORTED");
});

test("does not permit provisional operation for a State outside the explicit rollout allowlist", () => {
  const changed = structuredClone(canonicalStates);
  changed[0].code = "NG-LA";
  const digest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates: changed });
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    canonicalStates: changed,
    operationalScopes: [{ ...operationalScope, canonicalSnapshotDigest: digest }],
  }));
  assert.equal(prepared.reason, "PROVISIONAL_OPERATIONAL_SCOPE_STALE_OR_UNSUPPORTED");
});


function approvedMapping({ feature, level, canonicalTarget, parentFeature = null }) {
  const reviewerUserId = "reviewer-approved";
  const reviewedAt = new Date("2026-11-30T12:00:00.000Z");
  const classification = "EXACT_NAME_AND_HIERARCHY";
  const decision = {
    schemaVersion: 1,
    level,
    classification,
    source: {
      datasetKey: dataset.sourceKey,
      featureId: feature.sourceFeatureId,
      code: feature.sourceCode,
      name: feature.sourceName,
      ...(level === "LGA" ? {
        parentFeatureId: parentFeature.sourceFeatureId,
        parentCode: feature.parentSourceCode,
        parentName: feature.parentSourceName,
      } : {}),
    },
    corroboratingSource: {
      datasetKey: "OCHA_NGA_COD_AB_V01",
      featureId: `ocha-${feature.sourceFeatureId}`,
      code: `OCHA-${feature.sourceCode}`,
      name: feature.sourceName,
      ...(level === "LGA" ? {
        parentFeatureId: "ocha-osun",
        parentCode: "NG030",
        parentName: "Osun",
      } : {}),
    },
    canonical: level === "STATE"
      ? { stateId: canonicalState.id, stateName: canonicalState.name }
      : {
        stateId: canonicalState.id,
        stateName: canonicalState.name,
        parentStateId: canonicalState.id,
        lgaId: canonicalTarget.id,
        lgaName: canonicalTarget.name,
      },
    spatialAssessment: { status: "CONSISTENT", overlapRatio: 1, rationale: "Independent polygon comparison reviewed." },
    evidence: (level === "LGA" ? ["National Bureau of Statistics", "Independent administrative source"] : ["National Bureau of Statistics"])
      .map(publisher => ({
        publisher,
        url: "https://example.gov.ng/administrative-reference",
        evidenceType: "OFFICIAL_ADMINISTRATIVE_REFERENCE",
        supports: ["identity", "hierarchy"],
        relevanceRationale: "Supports the source-to-canonical administrative identity.",
      })),
    decision: {
      status: "APPROVED",
      reviewerUserId,
      reviewedAt: reviewedAt.toISOString(),
      rationale: "Identity and hierarchy evidence independently reviewed.",
      spatialConflictDisposition: null,
    },
  };
  return {
    id: `approved-${level.toLowerCase()}-${feature.id}`,
    datasetId: dataset.id,
    featureId: feature.id,
    featureLevel: level,
    stateId: canonicalState.id,
    ...(level === "LGA" ? { lgaId: canonicalTarget.id } : {}),
    reviewStatus: "APPROVED",
    canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    mappingMethod: classification,
    reviewedByUserId: reviewerUserId,
    reviewedAt,
    evidence: {
      canonicalSnapshot: {
        key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
        digest: canonicalSnapshotDigest,
      },
      adjudicationSchemaVersion: 1,
      decision,
    },
  };
}

test("resolves an explicitly enabled reviewed Osun scope using approved mapping evidence", () => {
  const approvedState = approvedMapping({
    feature: stateFeature,
    level: "STATE",
    canonicalTarget: canonicalState,
  });
  const approvedLgas = lgaFeatures.map((feature, index) => approvedMapping({
    feature,
    level: "LGA",
    canonicalTarget: canonicalState.lgas[index],
    parentFeature: stateFeature,
  }));
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    stateMappings: [approvedState],
    lgaMappings: approvedLgas,
  }));

  assert.equal(prepared.status, "ready");
  assert.equal(prepared.operationalMode, "REVIEWED_SCOPED");
  assert.equal(prepared.states.length, 1);
  assert.equal(prepared.lgas.length, 30);
  assert.equal(prepared.operationalScopes[0].mappingMode, "REVIEWED");
  assert.equal(prepared.provisionalScopes.length, 0);
  const resolved = resolveNigeriaAdministrativePoint(prepared, { longitude: 0.5, latitude: 0.5 });
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.stateId, canonicalState.id);
  assert.equal(resolved.lgaId, canonicalState.lgas[0].id);
  assert.equal(resolved.operationalMode, "REVIEWED_SCOPED");
});

test("does not mix pending provisional and approved reviewed mappings in one scope", () => {
  const approvedState = approvedMapping({
    feature: stateFeature,
    level: "STATE",
    canonicalTarget: canonicalState,
  });
  const approvedFirstLga = approvedMapping({
    feature: lgaFeatures[0],
    level: "LGA",
    canonicalTarget: canonicalState.lgas[0],
    parentFeature: stateFeature,
  });
  const mixedLgas = [approvedFirstLga, ...lgaMappings.slice(1)];
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    stateMappings: [approvedState],
    lgaMappings: mixedLgas,
  }));
  assert.equal(prepared.status, "provisional-mapping-state-invalid");
  assert.equal(prepared.reason, "PROVISIONAL_MAPPING_REVIEW_STATE_MIXED_OR_UNSUPPORTED");
});

test("rejects reviewed mappings whose persisted decision no longer matches the source feature", () => {
  const approvedState = approvedMapping({
    feature: stateFeature,
    level: "STATE",
    canonicalTarget: canonicalState,
  });
  const approvedLgas = lgaFeatures.map((feature, index) => approvedMapping({
    feature,
    level: "LGA",
    canonicalTarget: canonicalState.lgas[index],
    parentFeature: stateFeature,
  }));
  approvedLgas[0] = {
    ...approvedLgas[0],
    evidence: {
      ...approvedLgas[0].evidence,
      decision: {
        ...approvedLgas[0].evidence.decision,
        source: {
          ...approvedLgas[0].evidence.decision.source,
          name: "Tampered source name",
        },
      },
    },
  };
  const prepared = prepareNigeriaAdministrativeBoundaries(fixture({
    stateMappings: [approvedState],
    lgaMappings: approvedLgas,
  }));
  assert.equal(prepared.status, "reviewed-lga-mapping-invalid");
  assert.equal(prepared.reason, "REVIEWED_LGA_MAPPING_EVIDENCE_INVALID");
});
