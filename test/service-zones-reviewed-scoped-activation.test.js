import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import {
  NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  NIGERIA_PROVISIONAL_SOURCE_VERSION,
} from "../src/modules/geography/nigeria-administrative-coordinate-resolution.js";

const now = new Date("2026-11-30T12:00:00.000Z");
const reviewedAt = new Date("2026-11-29T12:00:00.000Z");
const world = {
  type: "Polygon",
  coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]],
};
const zoneBoundary = {
  type: "Polygon",
  coordinates: [[[3, 6], [4, 6], [4, 7], [3, 7], [3, 6]]],
};
const stable = value => {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
};
const hash = value => createHash("sha256").update(value).digest("hex");

const canonicalState = {
  id: "osun-state",
  countryId: "nigeria",
  code: "NG-OS",
  name: "Osun",
  isActive: true,
  country: { code: "NG", isActive: true },
  lgas: [],
};
for (let i = 1; i <= 30; i += 1) {
  canonicalState.lgas.push({
    id: "osun-lga-" + i,
    stateId: canonicalState.id,
    code: "NG030" + String(i).padStart(3, "0"),
    name: "Osun LGA " + i,
  });
}
const canonicalStates = [canonicalState];
const canonicalSnapshotDigest = nigeriaCanonicalGeographySnapshotDigest({ canonicalStates });
const dataset = {
  id: "pending-grid3",
  sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION,
  verificationStatus: "PENDING",
  verifiedAt: null,
  verificationReportSha256: null,
  verificationCanonicalSnapshotDigest: null,
};
const stateFeature = {
  id: "source-osun",
  datasetId: dataset.id,
  level: "STATE",
  sourceFeatureId: "1156",
  sourceName: "Osun",
  sourceCode: "OS",
  validationStatus: "STRUCTURE_VALIDATED",
  geometry: world,
  geometrySha256: hash(stable(world)),
};
const lgaFeatures = canonicalState.lgas.map((lga, index) => {
  const geometry = world;
  return {
    id: "source-lga-" + (index + 1),
    datasetId: dataset.id,
    level: "LGA",
    sourceFeatureId: String(28101 + index),
    sourceName: lga.name,
    sourceCode: "300" + String(index + 1).padStart(2, "0"),
    parentSourceCode: "OS",
    parentSourceName: "Osun",
    validationStatus: "STRUCTURE_VALIDATED",
    geometry,
    geometrySha256: hash(stable(geometry)),
  };
});

function reviewedMapping({ feature, level, canonicalTarget, parentFeature = null }) {
  const reviewerUserId = "reviewer-" + level.toLowerCase();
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
      featureId: "ocha-" + feature.sourceFeatureId,
      code: "OCHA-" + feature.sourceCode,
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
    evidence: (level === "LGA"
      ? ["National Bureau of Statistics", "Independent administrative source"]
      : ["National Bureau of Statistics"])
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
    id: "approved-" + level.toLowerCase() + "-" + feature.id,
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

const stateMapping = reviewedMapping({
  feature: stateFeature,
  level: "STATE",
  canonicalTarget: canonicalState,
});
const lgaMappings = lgaFeatures.map((feature, index) => reviewedMapping({
  feature,
  level: "LGA",
  canonicalTarget: canonicalState.lgas[index],
  parentFeature: stateFeature,
}));
const operationalScope = {
  id: "osun-scope",
  datasetId: dataset.id,
  stateId: canonicalState.id,
  status: "ENABLED",
  crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  canonicalSnapshotDigest,
  expectedLgaCount: 30,
};

function fixture() {
  const zone = {
    id: "zone-osun",
    stateId: canonicalState.id,
    lgaId: canonicalState.lgas[0].id,
    code: "NG-OS-TEST",
    name: "Osun Test Zone",
    isActive: false,
    boundaryGeoJson: zoneBoundary,
    state: { ...canonicalState, country: { code: "NG", isActive: true } },
    lga: canonicalState.lgas[0],
    availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }],
  };
  const auditEvents = [];
  let updated = null;
  const tx = {
    serviceZone: {
      findUnique: async () => zone,
      findMany: async () => [],
      update: async ({ data }) => {
        updated = { ...zone, ...data };
        return updated;
      },
    },
    pricingRule: { findMany: async () => [] },
    hubPoint: { count: async () => 0 },
    administrativeBoundaryDataset: {
      findFirst: async ({ where }) => where.verificationStatus === "VERIFIED" ? null : dataset,
    },
    administrativeBoundaryOperationalScope: {
      findMany: async () => [operationalScope],
    },
    administrativeBoundaryFeature: {
      findMany: async () => [stateFeature, ...lgaFeatures],
    },
    administrativeBoundaryStateMapping: {
      findMany: async () => [stateMapping],
    },
    administrativeBoundaryLgaMapping: {
      findMany: async () => lgaMappings,
    },
    state: {
      findMany: async () => canonicalStates,
    },
    operationalAuditEvent: {
      create: async ({ data }) => {
        auditEvents.push(data);
        return { id: "audit-1", ...data };
      },
    },
  };
  const prismaClient = {
    serviceZone: { findMany: async () => [] },
    $transaction: async callback => callback(tx),
  };
  return {
    service: createServiceZonesAdminService({ prismaClient, clock: () => now }),
    auditEvents,
    get updated() { return updated; },
  };
}

test("parcel service-zone activation accepts a fully reviewed Osun operational scope and records its mode", async () => {
  const f = fixture();
  const result = await f.service.setActive("zone-osun", true, "admin-1");

  assert.equal(result.isActive, true);
  assert.equal(f.updated.isActive, true);
  assert.equal(f.auditEvents.length, 1);
  const readiness = f.auditEvents[0].metadata.activationReadiness[0];
  assert.equal(readiness.canonicalGeographyMode, "REVIEWED_SCOPED");
  assert.equal(readiness.scopedOperationalGeography.stateCode, "NG-OS");
  assert.equal(readiness.scopedOperationalGeography.mappingMode, "REVIEWED");
  assert.equal(readiness.canonicalLgaContainment, "VALID");
  assert.equal(readiness.corridorTariffRequiredForActivation, false);
});
