ALTER TABLE "administrative_boundary_datasets"
  ADD COLUMN "verificationRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "administrative_boundary_datasets"
  ADD COLUMN "verifiedByUserId" TEXT;

ALTER TABLE "administrative_boundary_datasets"
  ADD CONSTRAINT "administrative_boundary_datasets_verifiedByUserId_fkey"
  FOREIGN KEY ("verifiedByUserId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "administrative_boundary_datasets"
  ADD CONSTRAINT "administrative_boundary_datasets_verified_reviewer_check"
  CHECK (
    ("verificationStatus" = 'VERIFIED' AND "verifiedByUserId" IS NOT NULL)
    OR
    ("verificationStatus" <> 'VERIFIED' AND "verifiedByUserId" IS NULL)
  );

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
      "verifiedByUserId" = NULL,
      "verificationRevision" = "verificationRevision" + 1,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = affected_dataset_id;

  IF TG_OP = 'UPDATE' AND OLD."datasetId" <> NEW."datasetId" THEN
    UPDATE "administrative_boundary_datasets"
    SET "verificationStatus" = 'PENDING',
        "verificationReportSha256" = NULL,
        "verifiedAt" = NULL,
        "verifiedByUserId" = NULL,
        "verificationRevision" = "verificationRevision" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = OLD."datasetId";
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
