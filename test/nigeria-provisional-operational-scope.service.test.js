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
    sourceName: row.source_name, sourceCode: row.source_code, parentSourceCode: stateRow.source_code,
    validationStatus: "STRUCTURE_VALIDATED", geometry: polygon, geometrySha256,
  }))];
  const dataset = {
    id: "dataset-1", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: NIGERIA_PROVISIONAL_SOURCE_VERSION,
    manifest: { files: { states: { sha256: crosswalkManifest.source.hashes.states }, lgas: { sha256: crosswalkManifest.source.hashes.lgas } } },
    license: "CC BY 4.0", attribution: "GRID3 Nigeria Operational Administrative Boundaries",
    verificationStatus: "PENDING", verificationRevision: 0, updatedAt: new Date("2026-11-30T00:00:00.000Z"),
  };
  const writes = { stateMappings: [], lgaMappings: [], scope: null, scopeUpdate: null, audit: null, datasetUpdate: null };
  let approvedStateMapping = null;
  let approvedLgaMappings = [];
  const tx = {
    user: {
      findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }),
      findMany: async ({ where }) => [...new Set(["admin-1", "reviewer-1", ...(where?.id?.in ?? [])])].map(id => ({ id })),
    },
    administrativeBoundaryDataset: {
      findUnique: async () => dataset,
      updateMany: async args => { writes.datasetUpdate = args; return { count: 1 }; },
    },
    state: { findMany: async () => [state], findFirst: async () => state },
    administrativeBoundaryFeature: { findMany: async () => features },
    administrativeBoundaryStateMapping: {
      findFirst: async () => null,
      findUnique: async () => approvedStateMapping,
      findMany: async () => approvedStateMapping ? [approvedStateMapping] : [],
      upsert: async args => { writes.stateMappings.push(args); return { id: "state-map", ...args.create }; },
    },
    administrativeBoundaryLgaMapping: {
      findFirst: async () => null,
      findUnique: async () => null,
      findMany: async () => approvedLgaMappings,
      upsert: async args => { writes.lgaMappings.push(args); return { id: `lga-map-${writes.lgaMappings.length}`, ...args.create }; },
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
  const prismaClient = { $transaction: async callback => callback(tx) };
  return {
    service: createNigeriaProvisionalOperationalScopeService({ prismaClient, digestCanonicalSnapshot: () => NIGERIA_CANONICAL_SNAPSHOT_DIGEST }),
    writes, state, csv, tx, features, dataset,
    setReviewedMappings: (stateMapping, lgaMappings) => { approvedStateMapping = stateMapping; approvedLgaMappings = lgaMappings; },
  };
}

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
  assert.ok(f.writes.stateMappings.every(row => row.create.reviewStatus === "PENDING"));
  assert.ok(f.writes.lgaMappings.every(row => row.create.reviewStatus === "PENDING"));
  assert.ok(f.writes.lgaMappings.every(row => row.create.mappingMethod === "PROVISIONAL_CROSSWALK_V1"));
  assert.equal(f.writes.scope.status, "ENABLED");
  assert.equal(f.writes.scope.crosswalkSha256, NIGERIA_PROVISIONAL_CROSSWALK_SHA256);
  assert.equal(f.writes.datasetUpdate.data.verificationRevision.increment, 1);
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
