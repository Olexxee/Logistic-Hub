import { createHash } from "node:crypto";
import { basename, extname } from "node:path";

const REQUIRED_TEXT = [
  "datasetTitle", "publisher", "sourceUrl", "sourceVersion", "mediaType", "crs",
  "license", "attribution", "lineageDescription",
];
const LINEAGE_ASSESSMENTS = new Set(["INDEPENDENT", "SHARED_LINEAGE", "UNKNOWN"]);

const isText = value => typeof value === "string" && value.trim().length > 0;
const isIsoDate = value => isText(value) && !Number.isNaN(Date.parse(value));

export function validateOsgofReferenceMetadata(metadata) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error("OSGOF metadata must be a JSON object.");
  }
  for (const field of REQUIRED_TEXT) {
    if (!isText(metadata[field])) throw new Error("OSGOF metadata is missing required field: " + field + ".");
  }
  let sourceUrl;
  try { sourceUrl = new URL(metadata.sourceUrl); } catch { throw new Error("sourceUrl must be a valid HTTPS URL."); }
  if (sourceUrl.protocol !== "https:") throw new Error("sourceUrl must use HTTPS.");
  if (!isIsoDate(metadata.acquiredAt)) throw new Error("acquiredAt must be an ISO-compatible timestamp.");
  if (!metadata.temporalValidity || !isIsoDate(metadata.temporalValidity.start) ||
      !isIsoDate(metadata.temporalValidity.end) ||
      Date.parse(metadata.temporalValidity.start) > Date.parse(metadata.temporalValidity.end)) {
    throw new Error("temporalValidity must contain an ordered start and end date.");
  }
  if (!Array.isArray(metadata.featureLevels) || metadata.featureLevels.length === 0 ||
      metadata.featureLevels.some(value => !isText(value))) {
    throw new Error("featureLevels must be a non-empty array of labels.");
  }
  if (!metadata.featureCounts || typeof metadata.featureCounts !== "object" ||
      Array.isArray(metadata.featureCounts) || Object.keys(metadata.featureCounts).length === 0 ||
      Object.values(metadata.featureCounts).some(value => !Number.isInteger(value) || value < 0)) {
    throw new Error("featureCounts must be an object of non-negative integer counts.");
  }
  if (!LINEAGE_ASSESSMENTS.has(metadata.lineageAssessment)) {
    throw new Error("lineageAssessment must be INDEPENDENT, SHARED_LINEAGE, or UNKNOWN.");
  }
  if (metadata.lineageAssessment === "INDEPENDENT" && !isText(metadata.lineageEvidenceUrl)) {
    throw new Error("An INDEPENDENT lineage assessment requires lineageEvidenceUrl.");
  }
  if (metadata.lineageEvidenceUrl) {
    let lineageUrl;
    try { lineageUrl = new URL(metadata.lineageEvidenceUrl); } catch { throw new Error("lineageEvidenceUrl must be a valid HTTPS URL."); }
    if (lineageUrl.protocol !== "https:") throw new Error("lineageEvidenceUrl must use HTTPS.");
  }
  return metadata;
}

export function buildOsgofReferenceAcquisitionManifest({ metadata, originalFilename, bytes }) {
  validateOsgofReferenceMetadata(metadata);
  if (!isText(originalFilename)) throw new Error("Original filename is required.");
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error("The acquired source file must contain bytes.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const extension = extname(basename(originalFilename)).toLowerCase();
  return {
    reportType: "NIGERIA_OSGOF_REFERENCE_ACQUISITION",
    schemaVersion: 1,
    outcome: "ACQUIRED_PENDING_SOURCE_AND_GEOMETRY_REVIEW",
    acquiredAt: metadata.acquiredAt,
    source: {
      datasetTitle: metadata.datasetTitle.trim(),
      publisher: metadata.publisher.trim(),
      sourceUrl: metadata.sourceUrl,
      sourceItemId: metadata.sourceItemId ?? null,
      sourceVersion: metadata.sourceVersion.trim(),
      temporalValidity: metadata.temporalValidity,
      mediaType: metadata.mediaType.trim(),
      crs: metadata.crs.trim(),
      featureLevels: [...metadata.featureLevels],
      featureCounts: { ...metadata.featureCounts },
      license: metadata.license.trim(),
      attribution: metadata.attribution.trim(),
      lineageDescription: metadata.lineageDescription.trim(),
      lineageAssessment: metadata.lineageAssessment,
      lineageEvidenceUrl: metadata.lineageEvidenceUrl ?? null,
    },
    originalFile: {
      filename: basename(originalFilename),
      extension: extension || null,
      byteLength: bytes.length,
      sha256,
      hashAlgorithm: "SHA-256",
      hashScope: "Exact original acquired bytes; no parsing, normalization, or reserialization.",
    },
    review: {
      sourceIntegrityVerified: true,
      sourceLineageVerified: false,
      geometryInspected: false,
      geometryEvidenceEligible: false,
      independenceEstablished: metadata.lineageAssessment === "INDEPENDENT" && Boolean(metadata.lineageEvidenceUrl),
      status: "PENDING_HUMAN_SOURCE_AND_GEOMETRY_REVIEW",
      note: "Hashing proves byte identity only. It does not prove publisher authenticity, source independence, legal authority, or boundary correctness.",
    },
    safety: {
      adjudicationRegisterModified: false,
      stateDecisionsChanged: false,
      lgaDecisionsChanged: false,
      mappingsApproved: false,
      canonicalGeographyModified: false,
      serviceZonesModified: false,
      databaseMutationPerformed: false,
    },
  };
}
