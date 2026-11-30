import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseNigeriaCrosswalkCsv } from "./nigeria-provisional-canonical-crosswalk.js";
import { validateServiceZoneBoundary } from "./geojson-boundary.js";

export const OSUN_PROVISIONAL_SCOPE = Object.freeze({
  status: "PROVISIONAL_OPERATIONAL",
  stateSourceCode: "OS",
  canonicalStateCode: "NG-OS",
  canonicalStateSourceId: "NG030",
  sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
  sourceVersion: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
  crosswalkSha256: "3623be28514832b80d81a040841973ae72abfeffae494c77c085937c9812b47e",
  canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
  expectedStates: 1,
  expectedLgas: 30,
  policyVersion: "OSUN_PROVISIONAL_SCOPE_V1",
});

const sha256 = value => createHash("sha256").update(value).digest("hex");
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const geometrySha256 = geometry => sha256(stable(geometry));
let artifactPromise;

export async function loadOsunProvisionalCrosswalkArtifacts() {
  if (!artifactPromise) {
    artifactPromise = (async () => {
      const [csv, manifestText] = await Promise.all([
        readFile(new URL("../../../data/reference/nigeria/provisional/grid3-to-canonical-provisional-crosswalk-v1.csv", import.meta.url), "utf8"),
        readFile(new URL("../../../data/reference/nigeria/provisional/manifest-v1.json", import.meta.url), "utf8"),
      ]);
      const manifest = JSON.parse(manifestText);
      if (sha256(csv) !== OSUN_PROVISIONAL_SCOPE.crosswalkSha256 ||
          manifest.integrity?.provisionalCrosswalkCsv !== OSUN_PROVISIONAL_SCOPE.crosswalkSha256 ||
          manifest.source?.sourceVersion !== OSUN_PROVISIONAL_SCOPE.sourceVersion ||
          manifest.controls?.operationalUseAllowed !== false ||
          manifest.status !== "PROVISIONAL_NOT_APPROVED" ||
          manifest.controls?.allMappingsPending !== true ||
          manifest.controls?.allMappingsApprovalEligible !== false ||
          manifest.controls?.canonicalDatabaseModified !== false ||
          manifest.controls?.sourceGeometryModified !== false ||
          manifest.controls?.datasetAttested !== false) {
        throw new Error("The pinned Osun provisional crosswalk artifacts failed integrity or safety validation.");
      }
      return { csv, manifest, rows: parseNigeriaCrosswalkCsv(csv) };
    })().catch(error => {
      artifactPromise = null;
      throw error;
    });
  }
  return artifactPromise;
}

function unavailable(reason) {
  return { status: "unavailable", reason };
}

/**
 * Prepares the explicitly accepted Osun-only provisional boundary scope.
 * The national dataset remains PENDING; no national verification or mapping
 * approval is implied by this scoped operational policy.
 */
export function prepareOsunProvisionalAdministrativeBoundaries({
  dataset,
  features = [],
  canonicalStates = [],
  artifacts,
}) {
  const scope = OSUN_PROVISIONAL_SCOPE;
  if (!dataset?.id) return unavailable("OSUN_PROVISIONAL_DATASET_NOT_FOUND");
  if (dataset.sourceKey !== scope.sourceKey || dataset.sourceVersion !== scope.sourceVersion) {
    return unavailable("OSUN_PROVISIONAL_SOURCE_VERSION_MISMATCH");
  }
  if (dataset.verificationStatus !== "PENDING") {
    return unavailable("OSUN_PROVISIONAL_DATASET_STATUS_UNSUPPORTED");
  }
  const manifestFiles = dataset.manifest?.files;
  const databaseManifestVersion = manifestFiles?.states?.sha256 && manifestFiles?.lgas?.sha256
    ? `${manifestFiles.states.sha256}-${manifestFiles.lgas.sha256}`
    : null;
  if (databaseManifestVersion !== scope.sourceVersion || dataset.license !== "CC BY 4.0" ||
      !dataset.attribution?.trim() || !dataset.retrievedAt) {
    return unavailable("OSUN_PROVISIONAL_DATABASE_MANIFEST_MISMATCH");
  }
  if (!artifacts?.manifest || typeof artifacts.csv !== "string") {
    return unavailable("OSUN_PROVISIONAL_CROSSWALK_ARTIFACTS_UNAVAILABLE");
  }
  if (artifacts.manifest.source?.sourceVersion !== scope.sourceVersion ||
      artifacts.manifest.integrity?.provisionalCrosswalkCsv !== scope.crosswalkSha256 ||
      artifacts.manifest.controls?.operationalUseAllowed !== false ||
      artifacts.manifest.status !== "PROVISIONAL_NOT_APPROVED" ||
      artifacts.manifest.controls?.allMappingsPending !== true ||
      artifacts.manifest.controls?.allMappingsApprovalEligible !== false ||
      artifacts.manifest.controls?.canonicalDatabaseModified !== false ||
      artifacts.manifest.controls?.sourceGeometryModified !== false ||
      artifacts.manifest.controls?.datasetAttested !== false) {
    return unavailable("OSUN_PROVISIONAL_CROSSWALK_INTEGRITY_INVALID");
  }

  if (sha256(artifacts.csv) !== scope.crosswalkSha256) {
    return unavailable("OSUN_PROVISIONAL_CROSSWALK_CSV_HASH_MISMATCH");
  }
  const crosswalkRows = parseNigeriaCrosswalkCsv(artifacts.csv);
  const stateRows = crosswalkRows.filter(row => row.level === "STATE" && row.source_code === scope.stateSourceCode);
  const lgaRows = crosswalkRows.filter(row => row.level === "LGA" && row.source_parent_state_code === scope.stateSourceCode);
  if (stateRows.length !== scope.expectedStates || lgaRows.length !== scope.expectedLgas) {
    return unavailable("OSUN_PROVISIONAL_CROSSWALK_COVERAGE_INCOMPLETE");
  }
  const stateRow = stateRows[0];
  if (stateRow.canonical_source_id !== scope.canonicalStateSourceId ||
      stateRow.canonical_code !== scope.canonicalStateCode) {
    return unavailable("OSUN_PROVISIONAL_STATE_IDENTITY_MISMATCH");
  }

  const canonicalMatches = canonicalStates.filter(state =>
    state.country?.code === "NG" && state.code === scope.canonicalStateCode
  );
  if (canonicalMatches.length !== 1) return unavailable("OSUN_CANONICAL_STATE_NOT_UNIQUE");
  const canonicalState = canonicalMatches[0];
  if (canonicalState.name !== "Osun") return unavailable("OSUN_CANONICAL_STATE_NAME_MISMATCH");

  const allOsunStateFeatures = features.filter(feature =>
    feature.datasetId === dataset.id && feature.level === "STATE" && feature.sourceCode === scope.stateSourceCode
  );
  const stateFeatures = allOsunStateFeatures.filter(feature =>
    feature.sourceFeatureId === stateRow.source_feature_id &&
    feature.sourceName === stateRow.source_name
  );
  if (allOsunStateFeatures.length !== 1 || stateFeatures.length !== 1 ||
      stateFeatures[0].validationStatus !== "STRUCTURE_VALIDATED" ||
      stateFeatures[0].geometrySha256 !== geometrySha256(stateFeatures[0].geometry)) {
    return unavailable("OSUN_SOURCE_STATE_FEATURE_NOT_UNIQUE_OR_VALID");
  }
  const stateGeometry = validateServiceZoneBoundary(stateFeatures[0].geometry);
  if (!stateGeometry.valid) return unavailable("OSUN_SOURCE_STATE_GEOMETRY_INVALID");

  const canonicalLgas = canonicalState.lgas ?? [];
  if (canonicalLgas.length !== scope.expectedLgas) return unavailable("OSUN_CANONICAL_LGA_COUNT_MISMATCH");
  const canonicalByCode = new Map();
  for (const lga of canonicalLgas) {
    if (!lga.code || canonicalByCode.has(lga.code)) return unavailable("OSUN_CANONICAL_LGA_CODES_NOT_UNIQUE");
    canonicalByCode.set(lga.code, lga);
  }
  const seenSourceCodes = new Set();
  const seenCanonicalCodes = new Set();
  const osunSourceLgaFeatures = features.filter(feature =>
    feature.datasetId === dataset.id && feature.level === "LGA" && feature.parentSourceCode === scope.stateSourceCode
  );
  if (osunSourceLgaFeatures.length !== scope.expectedLgas) {
    return unavailable("OSUN_SOURCE_LGA_FEATURE_COUNT_MISMATCH");
  }
  const preparedLgas = [];
  for (const row of lgaRows) {
    if (!row.source_code || seenSourceCodes.has(row.source_code) ||
        !row.canonical_code || seenCanonicalCodes.has(row.canonical_code) ||
        row.canonical_parent_state_source_id !== scope.canonicalStateSourceId ||
        row.canonical_parent_state_code !== scope.canonicalStateCode) {
      return unavailable("OSUN_PROVISIONAL_LGA_CROSSWALK_NOT_ONE_TO_ONE");
    }
    seenSourceCodes.add(row.source_code);
    seenCanonicalCodes.add(row.canonical_code);

    const sourceFeatures = features.filter(feature =>
      feature.datasetId === dataset.id && feature.level === "LGA" &&
      feature.sourceFeatureId === row.source_feature_id &&
      feature.sourceCode === row.source_code &&
      feature.sourceName === row.source_name &&
      feature.parentSourceCode === scope.stateSourceCode
    );
    if (sourceFeatures.length !== 1 || sourceFeatures[0].validationStatus !== "STRUCTURE_VALIDATED" ||
        sourceFeatures[0].geometrySha256 !== geometrySha256(sourceFeatures[0].geometry)) {
      return unavailable("OSUN_SOURCE_LGA_FEATURE_NOT_UNIQUE_OR_VALID");
    }
    const canonicalLga = canonicalByCode.get(row.canonical_code);
    if (!canonicalLga || canonicalLga.stateId !== canonicalState.id) {
      return unavailable("OSUN_CANONICAL_LGA_TARGET_NOT_FOUND");
    }
    const geometry = validateServiceZoneBoundary(sourceFeatures[0].geometry);
    if (!geometry.valid) return unavailable("OSUN_SOURCE_LGA_GEOMETRY_INVALID");

    preparedLgas.push({
      featureId: sourceFeatures[0].id,
      stateId: canonicalState.id,
      lgaId: canonicalLga.id,
      geometry: sourceFeatures[0].geometry,
      provisionalMapping: {
        sourceCode: row.source_code,
        canonicalCode: row.canonical_code,
        candidateBasis: row.candidate_basis,
        spatialReviewPriority: row.spatial_review_priority || null,
        reciprocalDifferentNameLead: row.reciprocal_different_name_lead === "true",
        intersectionOverUnion: row.intersection_over_union === "" ? null : Number(row.intersection_over_union),
      },
    });
  }
  if (seenSourceCodes.size !== scope.expectedLgas || seenCanonicalCodes.size !== scope.expectedLgas) {
    return unavailable("OSUN_PROVISIONAL_LGA_CROSSWALK_COVERAGE_INCOMPLETE");
  }

  return {
    status: "ready",
    datasetId: dataset.id,
    sourceVersion: dataset.sourceVersion,
    canonicalSnapshotKey: scope.canonicalSnapshotKey,
    canonicalSnapshotDigest: null,
    states: [{
      featureId: stateFeatures[0].id,
      stateId: canonicalState.id,
      geometry: stateFeatures[0].geometry,
    }],
    lgas: preparedLgas,
    operationalScope: {
      status: scope.status,
      policyVersion: scope.policyVersion,
      stateCode: scope.canonicalStateCode,
      stateId: canonicalState.id,
      mappingCount: scope.expectedLgas + scope.expectedStates,
      sourceVersion: scope.sourceVersion,
      crosswalkSha256: scope.crosswalkSha256,
      unresolvedSpatialReviewCount: preparedLgas.filter(row =>
        row.provisionalMapping.reciprocalDifferentNameLead ||
        row.provisionalMapping.spatialReviewPriority === "P1_LOW_IOU_EXACT_NAME"
      ).length,
    },
  };
}
