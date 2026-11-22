ALTER TABLE "administrative_boundary_datasets"
  ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "verificationReportSha256" TEXT,
  ADD COLUMN "verifiedAt" TIMESTAMP(3);

CREATE INDEX "administrative_boundary_datasets_sourceKey_verificationStatus_idx"
  ON "administrative_boundary_datasets"("sourceKey", "verificationStatus");

ALTER TABLE "administrative_boundary_datasets"
  ADD CONSTRAINT "administrative_boundary_datasets_verificationStatus_check"
  CHECK ("verificationStatus" IN ('PENDING', 'VERIFIED', 'FAILED', 'RETIRED'));

ALTER TABLE "administrative_boundary_datasets"
  ADD CONSTRAINT "administrative_boundary_datasets_verified_attestation_check"
  CHECK (
    ("verificationStatus" = 'VERIFIED'
      AND "verificationReportSha256" ~ '^[0-9a-f]{64}$'
      AND "verifiedAt" IS NOT NULL)
    OR
    ("verificationStatus" <> 'VERIFIED'
      AND "verificationReportSha256" IS NULL
      AND "verifiedAt" IS NULL)
  );

-- Any mutation to source geometries or identity mappings invalidates the
-- dataset attestation. Re-verification is required before resolution resumes.
CREATE OR REPLACE FUNCTION invalidate_administrative_boundary_dataset_attestation()
RETURNS TRIGGER AS $$
DECLARE
  affected_dataset_id TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    affected_dataset_id := OLD."datasetId";
  ELSE
    affected_dataset_id := NEW."datasetId";
  END IF;

  UPDATE "administrative_boundary_datasets"
  SET "verificationStatus" = 'PENDING',
      "verificationReportSha256" = NULL,
      "verifiedAt" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = affected_dataset_id;

  IF TG_OP = 'UPDATE' AND OLD."datasetId" <> NEW."datasetId" THEN
    UPDATE "administrative_boundary_datasets"
    SET "verificationStatus" = 'PENDING',
        "verificationReportSha256" = NULL,
        "verifiedAt" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = OLD."datasetId";
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "administrative_boundary_features_invalidate_attestation"
AFTER INSERT OR UPDATE OR DELETE ON "administrative_boundary_features"
FOR EACH ROW EXECUTE FUNCTION invalidate_administrative_boundary_dataset_attestation();

CREATE TRIGGER "administrative_boundary_state_mappings_invalidate_attestation"
AFTER INSERT OR UPDATE OR DELETE ON "administrative_boundary_state_mappings"
FOR EACH ROW EXECUTE FUNCTION invalidate_administrative_boundary_dataset_attestation();

CREATE TRIGGER "administrative_boundary_lga_mappings_invalidate_attestation"
AFTER INSERT OR UPDATE OR DELETE ON "administrative_boundary_lga_mappings"
FOR EACH ROW EXECUTE FUNCTION invalidate_administrative_boundary_dataset_attestation();
