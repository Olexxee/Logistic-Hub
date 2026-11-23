import {
  validateNigeriaCrosswalkDecisionRegister,
} from "./nigeria-crosswalk-adjudication.js";

export const NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES = Object.freeze({
  constitution: {
    title: "Constitution of the Federal Republic of Nigeria, 1999",
    publisher: "Federal Republic of Nigeria",
    url: "https://www.fcthighcourt.gov.ng/wp-content/uploads/2022/01/Nigeria_Constitution_1999_en.pdf",
    evidenceType: "CONSTITUTIONAL_ADMINISTRATIVE_IDENTITY",
    supports: ["IDENTITY"],
    relevanceRationale:
      "Section 3(1) enumerates the 36 States by name; the First Schedule Part I identifies the States and their areas, while Part II defines the Federal Capital Territory. This establishes the legal administrative entities and official names. It does not certify either operational GIS polygon or its exact geometry.",
  },
  grid3Metadata: {
    title: "GRID3 NGA - Operational State Boundaries metadata",
    publisher: "eHealth Africa and Proxy Logics (GRID3)",
    url: "https://www.arcgis.com/sharing/rest/content/items/c41532b720504f4799fe20438b7e3b7f/info/metadata/metadata.xml?format=default&output=html",
    evidenceType: "SOURCE_DATASET_METADATA",
    supports: ["IDENTITY"],
    relevanceRationale:
      "The source publisher metadata identifies this as Nigeria-wide operational administrative level 1 State boundaries, credits eHealth Africa and Proxy Logics, and records the GRID3 dataset purpose and release. It establishes the provenance and meaning of the GRID3 source layer, not legal boundary certification.",
  },
  ochaLayerMetadata: {
    title: "OCHA Nigeria COD-AB administrative boundary service, State layer metadata",
    publisher: "UN OCHA Field Information Services; source attribution: OSGOF, eHealth Africa, United Nations Cartographic Section",
    url: "https://gis.unocha.org/server/rest/services/Hosted/NGA_Administrative_Bounderies/FeatureServer/5",
    evidenceType: "SOURCE_DATASET_METADATA",
    supports: ["IDENTITY"],
    relevanceRationale:
      "The OCHA-hosted FeatureServer identifies layer 5 as the Nigeria ADM1 State polygon layer and exposes the fid, adm1_en, adm1_pcode and adm0_pcode fields. The adjudication uses the captured 2019-04-17 source snapshot pinned by the OCHA manifest hashes; this live service URL is a source locator and may change independently. OCHA attribution overlaps with eHealth Africa/OSGOF, so the two GIS sources are not assumed to have wholly independent lineage.",
  },
});

const GRID3_DATASET_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const OCHA_DATASET_KEY = "OCHA_NGA_COD_AB_V01";
const EXPECTED_STATE_COUNT = 37;

const nonBlank = value => typeof value === "string" && value.trim().length > 0;
const normalize = value => String(value ?? "")
  .normalize("NFKC")
  .trim()
  .toLocaleLowerCase("en")
  .replace(/[’‘`´]/g, "'")
  .replace(/[‐‑‒–—]/g, "-")
  .replace(/\s+/g, " ");

function normalizeStateIdentity(value) {
  const normalized = normalize(value);
  if (normalized === "fct" || normalized === "federal capital territory") {
    return "federal capital territory";
  }
  return normalized;
}

function sourceFeatureEvidence(entry) {
  const grid3Id = encodeURIComponent(entry.source.featureId);
  const ochaId = encodeURIComponent(entry.corroboratingSource.featureId);
  const grid3Url =
    "https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_State_Boundaries_V2/FeatureServer/0/query" +
    `?where=uniq_id%3D${grid3Id}&outFields=uniq_id%2Cstatename%2Cstatecode&returnGeometry=false&f=pjson`;
  const ochaUrl =
    "https://gis.unocha.org/server/rest/services/Hosted/NGA_Administrative_Bounderies/FeatureServer/5/query" +
    `?where=fid%3D${ochaId}&outFields=fid%2Cadm0_en%2Cadm0_pcode%2Cadm1_en%2Cadm1_pcode&returnGeometry=false&f=pjson`;

  return [
    {
      title: `GRID3 State feature ${entry.source.featureId}: ${entry.source.name}`,
      publisher: "eHealth Africa and Proxy Logics (GRID3)",
      url: grid3Url,
      evidenceType: "SOURCE_PUBLISHER_FEATURE_RECORD",
      supports: ["IDENTITY"],
      relevanceRationale:
        `Feature-level source locator for GRID3 uniq_id ${entry.source.featureId}. The captured, hash-pinned GRID3 source record identifies ${entry.source.name} with source state code ${entry.source.code}. The live query is a locator; the captured source snapshot hashes remain the reproducible adjudication inputs.`,
    },
    {
      title: `OCHA ADM1 feature ${entry.corroboratingSource.featureId}: ${entry.corroboratingSource.name}`,
      publisher: "UN OCHA Field Information Services; source attribution: OSGOF, eHealth Africa, United Nations Cartographic Section",
      url: ochaUrl,
      evidenceType: "SOURCE_PUBLISHER_FEATURE_RECORD",
      supports: ["IDENTITY"],
      relevanceRationale:
        `Feature-level source locator for OCHA fid ${entry.corroboratingSource.featureId}. The captured OCHA COD-AB source record identifies ${entry.corroboratingSource.name} with ADM1 P-code ${entry.corroboratingSource.code} and country context Nigeria. The captured source snapshot hashes, rather than an unpinned future live response, define the reviewed source version.`,
    },
  ];
}

function evidenceKey(item) {
  return `${item.publisher}| ${item.url}`.toLocaleLowerCase("en");
}

export function attachNigeriaStateCrosswalkEvidence(register, options = {}) {
  if (register?.reportType !== "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER" ||
      register?.schemaVersion !== 1 || !Array.isArray(register.entries)) {
    throw new Error("A version 1 Nigeria crosswalk adjudication register is required.");
  }

  const states = register.entries.filter(entry => entry?.level === "STATE");
  if (states.length !== EXPECTED_STATE_COUNT) {
    throw new Error(`Expected exactly ${EXPECTED_STATE_COUNT} State decisions; received ${states.length}.`);
  }

  const seenGrid3 = new Set();
  const seenOcha = new Set();
  const seenCanonical = new Set();
  const updated = structuredClone(register);

  for (const entry of updated.entries.filter(item => item?.level === "STATE")) {
    if (entry.decision?.status !== "PENDING") {
      throw new Error("State evidence attachment requires every State decision to remain PENDING.");
    }
    if (entry.classification !== "EXACT_NAME_AND_HIERARCHY" ||
        entry.spatialAssessment?.status !== "CONSISTENT" ||
        typeof entry.spatialAssessment?.overlapRatio !== "number" ||
        entry.spatialAssessment.overlapRatio < 0.9) {
      throw new Error(`State ${entry.source?.name ?? "(unknown)"} is not eligible for the standard State evidence package; manual review required.`);
    }
    if (entry.source?.datasetKey !== GRID3_DATASET_KEY ||
        entry.corroboratingSource?.datasetKey !== OCHA_DATASET_KEY ||
        !nonBlank(entry.source?.featureId) || !nonBlank(entry.source?.code) ||
        !nonBlank(entry.source?.name) || !nonBlank(entry.corroboratingSource?.featureId) ||
        !nonBlank(entry.corroboratingSource?.code) || !nonBlank(entry.corroboratingSource?.name) ||
        normalizeStateIdentity(entry.source.name) !== normalizeStateIdentity(entry.corroboratingSource.name) ||
        !nonBlank(entry.canonical?.stateId) || !nonBlank(entry.canonical?.stateName) ||
        normalizeStateIdentity(entry.canonical.stateName) !== normalizeStateIdentity(entry.source.name)) {
      throw new Error(`State source/canonical identity is incomplete or inconsistent for ${entry.source?.name ?? "(unknown)"}.`);
    }

    const grid3Key = entry.source.featureId;
    const ochaKey = entry.corroboratingSource.featureId;
    const canonicalKey = entry.canonical.stateId;
    if (seenGrid3.has(grid3Key) || seenOcha.has(ochaKey) || seenCanonical.has(canonicalKey)) {
      throw new Error("State register contains duplicate source features or canonical State targets.");
    }
    seenGrid3.add(grid3Key);
    seenOcha.add(ochaKey);
    seenCanonical.add(canonicalKey);

    const additions = [
      NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES.constitution,
      NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES.grid3Metadata,
      NIGERIA_STATE_CROSSWALK_EVIDENCE_SOURCES.ochaLayerMetadata,
      ...sourceFeatureEvidence(entry),
    ];
    const existing = Array.isArray(entry.evidence) ? entry.evidence : [];
    const existingKeys = new Set(existing.map(evidenceKey));
    entry.evidence = [
      ...existing,
      ...additions.filter(item => !existingKeys.has(evidenceKey(item))),
    ];
    entry.researchNotes = {
      ...(entry.researchNotes ?? {}),
      stateEvidencePackage: {
        version: 1,
        outcome: "EVIDENCE_ATTACHED_PENDING_HUMAN_DECISION",
        spatialScreeningThresholdIou: 0.9,
        legalBoundaryCertification: false,
        sourceSnapshotPinned: true,
        approvalGranted: false,
      },
    };
  }

  if (seenGrid3.size !== EXPECTED_STATE_COUNT ||
      seenOcha.size !== EXPECTED_STATE_COUNT ||
      seenCanonical.size !== EXPECTED_STATE_COUNT) {
    throw new Error("State source and canonical inventories are not one-to-one.");
  }

  const validation = validateNigeriaCrosswalkDecisionRegister(
    updated,
    options.expectedInventory ?? {},
  );
  if (validation.outcome !== "REGISTER_STRUCTURE_VALID") {
    throw new Error(`Evidence-enriched register failed validation: ${validation.findings.map(item => item.code).join(", ")}`);
  }
  if (validation.counts.approved !== 0 || validation.counts.pending !== updated.entries.length) {
    throw new Error("State evidence attachment must not approve or finalize any decision.");
  }

  return {
    register: updated,
    report: {
      reportType: "NIGERIA_STATE_CROSSWALK_EVIDENCE_ATTACHMENT",
      schemaVersion: 1,
      outcome: "STATE_EVIDENCE_ATTACHED_PENDING_HUMAN_DECISION",
      counts: {
        states: states.length,
        stateEvidenceItems: updated.entries
          .filter(entry => entry.level === "STATE")
          .reduce((total, entry) => total + entry.evidence.length, 0),
        stateDecisionsPending: states.length,
        decisionsApproved: 0,
        totalDecisions: updated.entries.length,
      },
      validation,
      safety: {
        databaseReadOnly: true,
        databaseMutationPerformed: false,
        canonicalRecordsModified: false,
        serviceZonesModified: false,
        mappingsPersisted: false,
        mappingsApproved: false,
        identityVerified: false,
        approvalGranted: false,
      },
    },
  };
}
