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
