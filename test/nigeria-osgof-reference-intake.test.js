import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  buildOsgofReferenceAcquisitionManifest,
  validateOsgofReferenceMetadata,
} from "../src/modules/geography/nigeria-osgof-reference-acquisition.js";

const metadata = {
  datasetTitle: "Nigeria Administrative Units",
  publisher: "Office of the Surveyor General of the Federation",
  sourceUrl: "https://example.gov.ng/data/nigeria-boundaries.zip",
  sourceItemId: "official-item-123",
  sourceVersion: "2024-08-08",
  acquiredAt: "2026-11-23T04:00:00.000Z",
  temporalValidity: { start: "2000-01-01", end: "2024-08-08" },
  mediaType: "application/zip",
  crs: "EPSG:4326",
  featureLevels: ["State", "LGA"],
  featureCounts: { states: 37, lgas: 774 },
  license: "Attribution",
  attribution: "OSGOF",
  lineageDescription: "Publisher lineage statement pending inspection.",
  lineageAssessment: "UNKNOWN",
};

test("hashes exact original bytes without claiming geometry or legal verification", () => {
  const bytes = Buffer.from("original archive bytes");
  const report = buildOsgofReferenceAcquisitionManifest({ metadata, originalFilename: "boundaries.zip", bytes });
  assert.equal(report.originalFile.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(report.originalFile.byteLength, bytes.length);
  assert.equal(report.originalFile.hashScope, "Exact original acquired bytes; no parsing, normalization, or reserialization.");
  assert.equal(report.review.geometryEvidenceEligible, false);
  assert.equal(report.review.sourceLineageVerified, false);
  assert.equal(report.review.status, "PENDING_HUMAN_SOURCE_AND_GEOMETRY_REVIEW");
});

test("does not call an unknown lineage independent", () => {
  const report = buildOsgofReferenceAcquisitionManifest({ metadata, originalFilename: "boundaries.zip", bytes: Buffer.from("x") });
  assert.equal(report.review.independenceEstablished, false);
});

test("requires a cited lineage basis before marking independence", () => {
  assert.throws(() => validateOsgofReferenceMetadata({ ...metadata, lineageAssessment: "INDEPENDENT" }), /lineageEvidenceUrl/);
  assert.doesNotThrow(() => validateOsgofReferenceMetadata({
    ...metadata, lineageAssessment: "INDEPENDENT", lineageEvidenceUrl: "https://osgof.gov.ng/source-methodology",
  }));
});

test("rejects non-HTTPS source URLs", () => {
  assert.throws(() => validateOsgofReferenceMetadata({ ...metadata, sourceUrl: "http://example.gov.ng/data" }), /HTTPS/);
});

test("rejects invalid temporal validity", () => {
  assert.throws(() => validateOsgofReferenceMetadata({
    ...metadata, temporalValidity: { start: "2025-01-01", end: "2024-01-01" },
  }), /ordered/);
});

test("rejects missing feature inventory", () => {
  assert.throws(() => validateOsgofReferenceMetadata({ ...metadata, featureCounts: {} }), /featureCounts/);
});

test("rejects empty source bytes", () => {
  assert.throws(() => buildOsgofReferenceAcquisitionManifest({ metadata, originalFilename: "empty.zip", bytes: Buffer.alloc(0) }), /contain bytes/);
});

test("never changes crosswalk or operational geography", () => {
  const report = buildOsgofReferenceAcquisitionManifest({ metadata, originalFilename: "boundaries.zip", bytes: Buffer.from("x") });
  for (const value of Object.values(report.safety)) assert.equal(value, false);
});
