import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createNigeriaProvisionalOperationalScopeService } from "../src/modules/geography/nigeria-provisional-operational-scope.service.js";
import { parseNigeriaCrosswalkCsv } from "../src/modules/geography/nigeria-provisional-canonical-crosswalk.js";
import {
  NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
  NIGERIA_PROVISIONAL_SOURCE_VERSION,
} from "../src/modules/geography/nigeria-administrative-coordinate-resolution.js";
import { nigeriaCanonicalGeographySnapshotDigest } from "../src/modules/geography/nigeria-boundary-attestation.js";
import { NIGERIA_CANONICAL_SNAPSHOT_DIGEST, NIGERIA_CANONICAL_SNAPSHOT_KEY } from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

const polygon = { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometrySha256 = createHash("sha256").update(stable(polygon)).digest("hex");

async function fixture({ existingScope = null } = {}) {
  const directory = resolve(process.cwd(), "data/reference/nigeria/provisional");
  const [csv, manifestRaw] = await Promise.all([
    readFile(resolve(directory, "grid3-to-canonical-provisional-crosswalk-v1.csv"), "utf8"),
    readFile(resolve(directory, "manifest-v1.json"), "utf8"),
  ]);
  const crosswalkManifest = JSON.parse(manifestRaw);
  const rows = parseNigeriaCrosswalkCsv(csv);
  const stateRow = rows.find(row => row.level === "STATE" && row.canonical_code === "NG-OS");
  const lgaRows = rows.filter(row => row.level === "LGA" && row.canonical_parent_state_code === "NG-OS");
  const state = {
    id: "osun-state", countryId: "nigeria", code: "NG-OS", name: "Osun",
    country: { code: "NG" }, lgas: lgaRows.map((row, index) => ({
      id: `osun-lga-${index + 1}`, stateId: "osun-state", code: row.canonical_code, name: row.canonical_name,
    })),
  };
  const features = [{
    id: "state-feature", level: "STATE", sourceFeatureId: stateRow.source_feature_id,
    sourceName: stateRow.source_name, sourceCode: stateRow.source_code,
    validationStatus: "STRUCTURE_VALIDATED", geometry: polygon, geometrySha256,
  }, ...lgaRows.map((row, index) => ({
    id: `lga-feature-${index + 1}`, level: "LGA", sourceFeatureId: row.source_feature_id,
    sourceName: row.source_name, sourceCode: row.source_code, parentSourceCode: stateRow.source_code, parentSourceName: stateRow.source_name,
    validationStatus: "STRUCTURE_VALIDATED", geometry: polygon, geometrySha256,
  }))];
  const dataset = {
    id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION,
    manifest: { files: { states: { sha256: crosswalkManifest.source.hashes.states }, lgas: { sha256: crosswalkManifest.source.hashes.lgas } } },
    license: "CC BY 4.0", attribution: "GRID3 Nigeria Operational Administrative Boundaries",
    verificationStatus: "PENDING", verificationRevision: 0, updatedAt: new Date("2026-11-30T00:00:00.000Z"),
  };
  const writes = { stateMappings: [], lgaMappings: [], scope: null, scopeUpdate: null, audit: null, datasetUpdate: null, transactionOptions: null };
  let lgaMappingFindManyCalls = 0;
  let featureFindManyArgs = null;
  let approvedStateMapping = null;
  let approvedLgaMappings = [];
  let existingProvisionalLgaMappings = [];
  let targetConflictMappings = [];
  const lgaMappingQueries = [];
  const projectSelectedFields = (rows, select) => select
    ? rows.map(row => Object.fromEntries(Object.keys(select).filter(field => select[field]).map(field => [field, row[field]])))
    : rows;
  const tx = {
    user: {
      findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }),
      findMany: async ({ where }) => (where?.id?.in ?? []).filter(Boolean).map(id => ({ id })),
    },
    administrativeBoundaryDataset: {
      findUnique: async () => dataset,
      updateMany: async args => { writes.datasetUpdate = args; return { count: 1 }; },
    },
    state: { findMany: async () => [state], findFirst: async () => state },
    administrativeBoundaryFeature: { findMany: async args => { featureFindManyArgs = args; return features; } },
    administrativeBoundaryStateMapping: {
      findFirst: async () => null,
      findUnique: async () => approvedStateMapping ?? (writes.stateMappings[0] ? { id: "state-map", ...writes.stateMappings[0] } : null),
      findMany: async () => approvedStateMapping ? [approvedStateMapping] : writes.stateMappings.map((row, index) => ({ id: `state-map-${index}`, ...row })),
      createMany: async ({ data }) => { writes.stateMappings.push(...data); return { count: data.length }; },
    },
    administrativeBoundaryLgaMapping: {
      findFirst: async () => null,
      findUnique: async () => null,
      findMany: async args => {
        lgaMappingFindManyCalls += 1;
        lgaMappingQueries.push(args);
        const isTargetConflictQuery = Boolean(args.where?.lgaId && args.where?.featureId?.notIn);
        const rows = isTargetConflictQuery
          ? targetConflictMappings
          : [...approvedLgaMappings, ...existingProvisionalLgaMappings, ...writes.lgaMappings.map((row, index) => ({ id: `lga-map-${index + 1}`, ...row }))];
        return projectSelectedFields(rows, args.select);
      },
      createMany: async ({ data }) => { writes.lgaMappings.push(...data); return { count: data.length }; },
    },
    administrativeBoundaryOperationalScope: {
      findUnique: async () => existingScope,
      upsert: async args => { writes.scope = args.create; return { id: "osun-scope", ...args.create }; },
      create: async ({ data }) => { writes.scope = data; return { id: "osun-scope", ...data }; },
      update: async args => {
        writes.scopeUpdate = args;
        return { ...existingScope, ...args.data };
      },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { writes.audit = data; return { id: "audit-1", ...data }; },
    },
  };
  const prismaClient = {
    $transaction: async (callback, options) => {
      writes.transactionOptions = options;
      const before = structuredClone(writes);
      try {
        return await callback(tx);
      } catch (error) {
        for (const key of Object.keys(before)) writes[key] = before[key];
        throw error;
      }
    },
  };
  return {
    service: createNigeriaProvisionalOperationalScopeService({ prismaClient, digestCanonicalSnapshot: () => NIGERIA_CANONICAL_SNAPSHOT_DIGEST }),
    writes, state, csv, tx, features, dataset,
    get lgaMappingFindManyCalls() { return lgaMappingFindManyCalls; },
    get featureFindManyArgs() { return featureFindManyArgs; },
    get lgaMappingQueries() { return lgaMappingQueries; },
    setReviewedMappings: (stateMapping, lgaMappings) => { approvedStateMapping = stateMapping; approvedLgaMappings = lgaMappings; },
    setExistingLgaMappings: mappings => { existingProvisionalLgaMappings = mappings; },
    setTargetConflictMappings: mappings => { targetConflictMappings = mappings; },
  };
}

function makePendingLgaMappings(f) {
  return f.features.slice(1).map((feature, index) => ({
    id: `pending-osun-lga-map-${index + 1}`,
    datasetId: f.dataset.id,
    featureId: feature.id,
    stateId: f.state.id,
    lgaId: f.state.lgas[index].id,
    reviewStatus: "PENDING",
    mappingMethod: "PROVISIONAL_CROSSWALK_V1",
    reviewedByUserId: null,
    reviewedAt: null,
  }));
}

function makePendingStateMapping(f) {
  return {
    id: "pending-osun-state-map",
    datasetId: f.dataset.id,
    featureId: f.features[0].id,
    stateId: f.state.id,
    reviewStatus: "PENDING",
    mappingMethod: "PROVISIONAL_CROSSWALK_V1",
    reviewedByUserId: null,
    reviewedAt: null,
  };
}

async function expectExistingMappingConflict(mutator, expectedCode = "PROVISIONAL_LGA_MAPPING_CONFLICT") {
  const f = await fixture();
  const mappings = makePendingLgaMappings(f);
  mutator(mappings);
  f.setExistingLgaMappings(mappings);
  await assert.rejects(f.service.enable({
    actorUserId: "admin-1",
    stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "Verify provisional mapping integrity.",
  }), { code: expectedCode, statusCode: 409 });
  return { f, mappings };
}

test("accepts all 30 existing pending Osun mappings and selects mappingMethod from Prisma", async () => {
  const f = await fixture();
  const mappings = makePendingLgaMappings(f);
  const before = structuredClone(mappings);
  f.setReviewedMappings(makePendingStateMapping(f), []);
  f.setExistingLgaMappings(mappings);

  const result = await f.service.enable({
    actorUserId: "admin-1",
    stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "Enable the complete pending Osun provisional mapping set.",
  });

  assert.equal(result.status, "ENABLED");
  assert.equal(result.expectedLgaCount, 30);
  assert.equal(mappings.length, 30);
  assert.equal(f.lgaMappingQueries[1].select.mappingMethod, true);
  assert.equal(f.lgaMappingQueries[1].select.reviewStatus, true);
  assert.equal(f.writes.lgaMappings.length, 0, "existing mappings are validated, not rewritten");
  assert.equal(f.writes.stateMappings.length, 0, "the existing State mapping is not rewritten");
  assert.equal(f.writes.scope.status, "ENABLED");
  assert.deepEqual(mappings, before, "mapping decisions and evidence remain unchanged");
});

test("rejects an existing LGA mapping whose review status is not PENDING", async () => {
  const { mappings } = await expectExistingMappingConflict(rows => { rows[0].reviewStatus = "APPROVED"; });
  assert.equal(mappings[0].reviewStatus, "APPROVED", "the reviewed decision is not overwritten");
});

test("rejects an existing LGA mapping with the wrong canonical State", async () => {
  await expectExistingMappingConflict(rows => { rows[0].stateId = "different-state"; });
});

test("rejects an existing LGA mapping with the wrong canonical LGA", async () => {
  await expectExistingMappingConflict(rows => { rows[0].lgaId = "different-lga"; });
});

test("rejects an existing LGA mapping created with a different mapping method", async () => {
  await expectExistingMappingConflict(rows => { rows[0].mappingMethod = "MANUAL_REVIEW"; });
});

test("rejects duplicate existing mappings for the same source feature", async () => {
  await expectExistingMappingConflict(rows => { rows.push({ ...rows[0], id: "unexpected-duplicate" }); });
});

test("rejects two source features mapped to the same canonical LGA", async () => {
  await expectExistingMappingConflict(rows => { rows[1].lgaId = rows[0].lgaId; });
});

test("rolls back earlier transactional writes when an existing LGA mapping conflicts", async () => {
  const f = await fixture();
  const mappings = makePendingLgaMappings(f);
  mappings[0].reviewStatus = "APPROVED";
  f.setExistingLgaMappings(mappings);

  await assert.rejects(f.service.enable({
    actorUserId: "admin-1",
    stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "A conflicting reviewed mapping must abort activation.",
  }), { code: "PROVISIONAL_LGA_MAPPING_CONFLICT", statusCode: 409 });

  assert.equal(f.writes.stateMappings.length, 0, "the newly inserted State mapping is rolled back");
  assert.equal(f.writes.lgaMappings.length, 0);
  assert.equal(f.writes.scope, null);
  assert.equal(f.writes.audit, null);
});

test("repeated activation is idempotent for an already-enabled matching provisional scope", async () => {
  const f = await fixture({
    existingScope: {
      id: "osun-scope",
      datasetId: "dataset-1",
      stateId: "osun-state",
      status: "ENABLED",
      crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
      canonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
      expectedLgaCount: 30,
    },
  });
  const result = await f.service.enable({
    actorUserId: "admin-1",
    stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "Repeat activation safely.",
  });
  assert.equal(result.idempotent, true);
  assert.equal(f.writes.scope, null);
  assert.equal(f.writes.audit, null);
  assert.equal(f.writes.stateMappings.length, 0);
  assert.equal(f.writes.lgaMappings.length, 0);
});

test("rejects a canonical LGA already mapped from an unexpected source feature", async () => {
  const f = await fixture();
  const externalFeature = { id: "unexpected-source-feature", lgaId: f.state.lgas[0].id, featureId: "unexpected-source-feature" };
  f.setTargetConflictMappings([externalFeature]);
  await assert.rejects(f.service.enable({
    actorUserId: "admin-1",
    stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "An unexpected source assignment must block activation.",
  }), { code: "PROVISIONAL_LGA_TARGET_ALREADY_MAPPED", statusCode: 409 });
});

test("enables only the pinned Osun provisional scope and leaves all identity mappings pending", async () => {
  const f = await fixture();
  const result = await f.service.enable({
    actorUserId: "admin-1", stateCode: "NG-OS",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "Approved provisional Osun operating scope pending OSGOF reconciliation.",
  });
  assert.equal(result.status, "ENABLED");
  assert.equal(result.expectedLgaCount, 30);
  assert.equal(result.mappingRowsRemainPending, true);
  assert.equal(result.datasetAttested, false);
  assert.equal(result.serviceZonesModified, false);
  assert.equal(f.writes.stateMappings.length, 1);
  assert.equal(f.writes.lgaMappings.length, 30);
  assert.equal(f.lgaMappingFindManyCalls, 3, "LGA target conflicts, existing mappings, and post-insert integrity are batch-read.");
  assert.equal(f.writes.transactionOptions.isolationLevel, "Serializable");
  assert.equal(f.writes.transactionOptions.maxWait, 10000);
  assert.equal(f.writes.transactionOptions.timeout, 60000);
  assert.ok(f.writes.stateMappings.every(row => row.reviewStatus === "PENDING"));
  assert.ok(f.writes.lgaMappings.every(row => row.reviewStatus === "PENDING"));
  assert.ok(f.writes.lgaMappings.every(row => row.mappingMethod === "PROVISIONAL_CROSSWALK_V1"));
  assert.equal(f.writes.scope.status, "ENABLED");
  assert.equal(f.writes.scope.crosswalkSha256, NIGERIA_PROVISIONAL_CROSSWALK_SHA256);
  assert.equal(f.writes.datasetUpdate.data.verificationRevision.increment, 1);
  assert.equal(Object.hasOwn(f.writes.datasetUpdate.where, "updatedAt"), false, "scope writes compare the authoritative revision only");
  assert.equal(f.writes.audit.action, "NIGERIA_PROVISIONAL_OPERATIONAL_SCOPE_ENABLED");
  assert.equal(f.writes.audit.metadata.otherStatesEnabled, false);
});

test("refuses a provisional operational scope for any State other than Osun", async () => {
  const f = await fixture();
  await assert.rejects(f.service.enable({
    actorUserId: "admin-1", stateCode: "NG-LA",
    crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    reason: "Attempt to enable an unreviewed State scope.",
  }), { code: "PROVISIONAL_STATE_NOT_ENABLED", statusCode: 400 });
  assert.equal(f.writes.lgaMappings.length, 0);
});

test("disables the Osun provisional scope with a reason and immutable audit event", async () => {
  const existingScope = {
    id: "osun-scope", datasetId: "dataset-1", stateId: "osun-state",
    status: "ENABLED", crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    canonicalSnapshotDigest: "a".repeat(64), expectedLgaCount: 30,
  };
  const f = await fixture({ existingScope });
  const result = await f.service.disable({
    actorUserId: "admin-1", stateCode: "NG-OS",
    reason: "Disable Osun provisional scope pending geometry reconciliation.",
  });
  assert.equal(result.status, "DISABLED");
  assert.equal(result.idempotent, false);
  assert.equal(f.writes.scopeUpdate.data.status, "DISABLED");
  assert.ok(f.writes.scopeUpdate.data.disabledAt instanceof Date);
  assert.equal(f.writes.datasetUpdate.data.verificationRevision.increment, 1);
  assert.equal(f.writes.audit.action, "NIGERIA_PROVISIONAL_OPERATIONAL_SCOPE_DISABLED");
  assert.equal(f.writes.audit.reason, "Disable Osun provisional scope pending geometry reconciliation.");
  assert.equal(f.writes.lgaMappings.length, 0);
});

test("disabling an already-disabled Osun scope is idempotent", async () => {
  const f = await fixture({ existingScope: { id: "osun-scope", status: "DISABLED" } });
  const result = await f.service.disable({
    actorUserId: "admin-1", stateCode: "NG-OS",
    reason: "Confirm the Osun provisional scope remains disabled.",
  });
  assert.equal(result.status, "DISABLED");
  assert.equal(result.idempotent, true);
  assert.equal(f.writes.scopeUpdate, null);
  assert.equal(f.writes.datasetUpdate, null);
  assert.equal(f.writes.audit, null);
});

test("disabling provisional operational geography is restricted to Osun", async () => {
  const f = await fixture();
  await assert.rejects(f.service.disable({
    actorUserId: "admin-1", stateCode: "NG-LA",
    reason: "Attempt to disable a State outside the provisional allowlist.",
  }), { code: "PROVISIONAL_STATE_NOT_ENABLED", statusCode: 400 });
  assert.equal(f.writes.scopeUpdate, null);
});

test("disabling an absent Osun scope is idempotent and does not create a scope record", async () => {
  const f = await fixture();
  const result = await f.service.disable({
    actorUserId: "admin-1", stateCode: "NG-OS",
    reason: "Confirm there is no enabled Osun provisional scope.",
  });
  assert.equal(result.status, "DISABLED");
  assert.equal(result.idempotent, true);
  assert.equal(f.writes.scopeUpdate, null);
  assert.equal(f.writes.datasetUpdate, null);
  assert.equal(f.writes.audit, null);
});

function makeApprovedMapping({ id, feature, parentFeature = null, canonicalState, canonicalLga = null, reviewerUserId = "reviewer-1", reviewStatus = "APPROVED", digest = NIGERIA_CANONICAL_SNAPSHOT_DIGEST } = {}) {
  const level = feature.level;
  const reviewedAt = new Date("2026-11-30T12:00:00.000Z");
  const evidence = [
    {
      title: "Official administrative identity listing",
      publisher: "National Statistics Authority",
      url: "https://example.gov.ng/admin-identities",
      evidenceType: "OFFICIAL_LIST",
      supports: ["IDENTITY", "PARENT_STATE"],
      relevanceRationale: "Confirms the administrative identity and parent State.",
    },
    ...(level === "LGA" ? [{
      title: "Independent State administrative record",
      publisher: "Osun State Government",
      url: "https://osun.gov.ng/administrative-records",
      evidenceType: "ADMINISTRATIVE_REFERENCE",
      supports: ["IDENTITY", "PARENT_STATE"],
      relevanceRationale: "Independently corroborates the LGA identity and Osun parentage.",
    }] : []),
  ];
  return {
    id, datasetId: "dataset-1", featureId: feature.id, featureLevel: level,
    stateId: canonicalState.id, ...(canonicalLga ? { lgaId: canonicalLga.id } : {}),
    canonicalSnapshotKey: NIGERIA_CANONICAL_SNAPSHOT_KEY,
    reviewStatus, mappingMethod: "EXACT_NAME_AND_HIERARCHY",
    evidence: {
      canonicalSnapshot: { key: NIGERIA_CANONICAL_SNAPSHOT_KEY, digest },
      decision: {
        schemaVersion: 1,
        level,
        classification: "EXACT_NAME_AND_HIERARCHY",
        source: {
          datasetKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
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
          code: level === "STATE" ? "NG030" : "NG030011",
          name: feature.sourceName,
          ...(level === "LGA" ? {
            parentFeatureId: "ocha-osun-state",
            parentCode: "NG030",
            parentName: "Osun",
          } : {}),
        },
        canonical: {
          stateId: canonicalState.id,
          stateName: canonicalState.name,
          ...(canonicalLga ? { parentStateId: canonicalState.id, lgaId: canonicalLga.id, lgaName: canonicalLga.name } : {}),
        },
        spatialAssessment: { status: "CONSISTENT", overlapRatio: 0.95, metric: "INTERSECTION_OVER_UNION" },
        evidence,
        decision: {
          status: "APPROVED", reviewerUserId,
          reviewedAt: reviewedAt.toISOString(),
          rationale: "Source identity, canonical target, parent hierarchy and independent evidence reviewed.",
          spatialConflictDisposition: null,
        },
      },
    },
    reviewedByUserId: reviewerUserId,
    reviewedAt,
  };
}

async function reviewedFixture({ missingLga = false, duplicateTarget = false, staleGeometry = false, staleDigest = false, missingReviewer = false, wrongParent = false, existingScope = null, pendingLga = false } = {}) {
  const f = await fixture({ existingScope });
  const stateFeature = f.features[0];
  const lgaFeatures = f.features.slice(1);
  if (staleGeometry) lgaFeatures[0].geometrySha256 = "0".repeat(64);
  const stateMapping = makeApprovedMapping({
    id: "approved-osun-state-map", feature: stateFeature, canonicalState: f.state,
    reviewerUserId: missingReviewer ? null : "reviewer-1",
    digest: staleDigest ? "0".repeat(64) : NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  });
  const lgaMappings = lgaFeatures.slice(0, missingLga ? 29 : 30).map((feature, index) => {
    const canonicalLga = duplicateTarget && index === 1 ? f.state.lgas[0] : f.state.lgas[index];
    return makeApprovedMapping({
      id: `approved-osun-lga-map-${index + 1}`,
      feature,
      parentFeature: stateFeature,
      canonicalState: f.state,
      canonicalLga,
      reviewStatus: pendingLga && index === 0 ? "PENDING" : "APPROVED",
      digest: staleDigest ? "0".repeat(64) : NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
    });
  });
  if (wrongParent && lgaMappings[0]) lgaMappings[0].stateId = "other-state";
  f.setReviewedMappings(stateMapping, lgaMappings);
  return { ...f, get featureFindManyArgs() { return f.featureFindManyArgs; }, stateMapping, lgaMappings };
}

test("reviewed Osun mode consumes 1 approved State and 30 approved LGAs without changing mappings", async () => {
  const f = await reviewedFixture();
  const stateEvidenceBefore = JSON.stringify(f.stateMapping.evidence);
  const stateReviewerBefore = f.stateMapping.reviewedByUserId;
  const stateReviewedAtBefore = f.stateMapping.reviewedAt.toISOString();
  const lgaEvidenceBefore = f.lgaMappings.map(mapping => JSON.stringify(mapping.evidence));
  const lgaReviewersBefore = f.lgaMappings.map(mapping => mapping.reviewedByUserId);
  const lgaReviewedAtBefore = f.lgaMappings.map(mapping => mapping.reviewedAt.toISOString());
  const result = await f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS",
    reason: "Enable Osun reviewed scope after all 31 identity decisions were independently approved.",
  });
  assert.equal(result.status, "ENABLED");
  assert.equal(result.expectedLgaCount, 30);
  assert.equal(f.featureFindManyArgs.select.parentSourceName, true);
  assert.equal(result.reviewedMappingsPreserved, true);
  assert.equal(result.nationalDatasetVerificationStatus, "PENDING");
  assert.equal(result.serviceZonesModified, false);
  assert.equal(result.availabilityModified, false);
  assert.equal(result.tariffsModified, false);
  assert.equal(f.writes.stateMappings.length, 0);
  assert.equal(f.writes.lgaMappings.length, 0);
  assert.equal(f.writes.datasetUpdate.data.verificationRevision.increment, 1);
  assert.equal(result.datasetVerificationRevision, 1);
  assert.equal(JSON.stringify(f.stateMapping.evidence), stateEvidenceBefore);
  assert.equal(f.stateMapping.reviewedByUserId, stateReviewerBefore);
  assert.equal(f.stateMapping.reviewedAt.toISOString(), stateReviewedAtBefore);
  assert.deepEqual(f.lgaMappings.map(mapping => JSON.stringify(mapping.evidence)), lgaEvidenceBefore);
  assert.deepEqual(f.lgaMappings.map(mapping => mapping.reviewedByUserId), lgaReviewersBefore);
  assert.deepEqual(f.lgaMappings.map(mapping => mapping.reviewedAt.toISOString()), lgaReviewedAtBefore);
  assert.equal(f.writes.scope.status, "ENABLED");
  assert.equal(f.writes.audit.action, "NIGERIA_REVIEWED_OSUN_OPERATIONAL_SCOPE_ENABLED");
  assert.equal(f.writes.audit.metadata.datasetVerificationRevision, 1);
  assert.equal(f.writes.audit.metadata.mappingRowsRemainApprovedAndUnchanged, true);
});

test("reviewed Osun mode rejects pending LGA mappings", async () => {
  const f = await reviewedFixture({ pendingLga: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Pending mapping must block scope.",
  }), { code: "REVIEWED_OSUN_LGA_MAPPING_INVALID", statusCode: 409 });
  assert.equal(f.writes.scope, null);
});

test("reviewed Osun mode rejects an incomplete 30-LGA mapping set", async () => {
  const f = await reviewedFixture({ missingLga: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Missing LGA must block scope.",
  }), { code: "REVIEWED_OSUN_LGA_MAPPING_COUNT_INVALID", statusCode: 409 });
});

test("reviewed Osun mode rejects a mapping that disagrees with the pinned canonical LGA target", async () => {
  const f = await reviewedFixture({ duplicateTarget: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Duplicate target must block scope.",
  }), { code: "REVIEWED_OSUN_LGA_MAPPING_INVALID", statusCode: 409 });
});

test("reviewed Osun mode rejects stale source geometry hashes", async () => {
  const f = await reviewedFixture({ staleGeometry: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Stale geometry hash must block scope.",
  }), { code: "REVIEWED_OSUN_LGA_SOURCE_INVALID", statusCode: 409 });
});

test("reviewed Osun mode rejects a stale canonical snapshot digest", async () => {
  const f = await reviewedFixture({ staleDigest: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Stale snapshot must block scope.",
  }), { code: "REVIEWED_OSUN_STATE_MAPPING_INVALID", statusCode: 409 });
});

test("reviewed Osun mode rejects missing reviewer identity", async () => {
  const f = await reviewedFixture({ missingReviewer: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Missing reviewer must block scope.",
  }), { code: "REVIEWED_OSUN_STATE_MAPPING_INVALID", statusCode: 409 });
});

test("reviewed Osun mode rejects an LGA mapped to a different canonical State", async () => {
  const f = await reviewedFixture({ wrongParent: true });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Wrong parent State must block scope.",
  }), { code: "REVIEWED_OSUN_LGA_MAPPING_INVALID", statusCode: 409 });
});

test("reviewed Osun mode is idempotent for a matching enabled scope", async () => {
  const existingScope = {
    id: "osun-scope", datasetId: "dataset-1", stateId: "osun-state",
    status: "ENABLED", crosswalkSha256: NIGERIA_PROVISIONAL_CROSSWALK_SHA256,
    canonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST, expectedLgaCount: 30,
  };
  const f = await reviewedFixture({ existingScope });
  const result = await f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Repeat reviewed scope verification safely.",
  });
  assert.equal(result.idempotent, true);
  assert.equal(f.writes.scope, null);
  assert.equal(f.writes.audit, null);
  assert.equal(f.writes.stateMappings.length, 0);
  assert.equal(f.writes.lgaMappings.length, 0);
});

test("reviewed Osun mode rejects a conflicting existing scope", async () => {
  const existingScope = {
    id: "osun-scope", datasetId: "dataset-1", stateId: "osun-state",
    status: "DISABLED", crosswalkSha256: "0".repeat(64),
    canonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST, expectedLgaCount: 30,
  };
  const f = await reviewedFixture({ existingScope });
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-OS", reason: "Conflicting scope requires remediation.",
  }), { code: "REVIEWED_SCOPE_EVIDENCE_CONFLICT", statusCode: 409 });
  assert.equal(f.writes.scope, null);
});

test("reviewed Osun mode cannot be used for another State", async () => {
  const f = await reviewedFixture();
  await assert.rejects(f.service.enableReviewed({
    actorUserId: "admin-1", stateCode: "NG-LA", reason: "No other State may be enabled.",
  }), { code: "REVIEWED_STATE_NOT_ENABLED", statusCode: 400 });
  assert.equal(f.writes.scope, null);
});
