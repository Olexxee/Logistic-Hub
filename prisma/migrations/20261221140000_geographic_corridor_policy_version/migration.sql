ALTER TABLE "geographic_corridors"
ADD COLUMN "policyVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "geographic_corridors"
ADD CONSTRAINT "geographic_corridors_policy_version_positive_check"
CHECK ("policyVersion" > 0);
