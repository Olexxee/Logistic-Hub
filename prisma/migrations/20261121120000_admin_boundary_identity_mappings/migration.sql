CREATE TYPE "AdministrativeBoundaryMappingReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE UNIQUE INDEX "administrative_boundary_features_id_datasetId_level_key"
ON "administrative_boundary_features"("id", "datasetId", "level");

CREATE TABLE "administrative_boundary_state_mappings" (
  "id" TEXT NOT NULL,
  "datasetId" TEXT NOT NULL,
  "featureId" TEXT NOT NULL,
  "featureLevel" "AdministrativeBoundaryLevel" NOT NULL DEFAULT 'STATE',
  "stateId" TEXT NOT NULL,
  "canonicalSnapshotKey" TEXT NOT NULL,
  "reviewStatus" "AdministrativeBoundaryMappingReviewStatus" NOT NULL DEFAULT 'PENDING',
  "mappingMethod" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "administrative_boundary_state_mappings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "administrative_boundary_state_mappings_feature_level_check" CHECK ("featureLevel" = 'STATE'),
  CONSTRAINT "administrative_boundary_state_mappings_snapshot_check" CHECK (length(trim("canonicalSnapshotKey")) > 0),
  CONSTRAINT "administrative_boundary_state_mappings_method_check" CHECK (length(trim("mappingMethod")) > 0),
  CONSTRAINT "administrative_boundary_state_mappings_approval_check" CHECK ("reviewStatus" <> 'APPROVED' OR ("reviewedByUserId" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
  CONSTRAINT "administrative_boundary_state_mappings_dataset_fkey" FOREIGN KEY ("datasetId") REFERENCES "administrative_boundary_datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_state_mappings_feature_fkey" FOREIGN KEY ("featureId", "datasetId", "featureLevel") REFERENCES "administrative_boundary_features"("id", "datasetId", "level") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_state_mappings_state_fkey" FOREIGN KEY ("stateId") REFERENCES "states"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_state_mappings_reviewer_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "administrative_boundary_state_mappings_datasetId_featureId_key" ON "administrative_boundary_state_mappings"("datasetId", "featureId");
CREATE UNIQUE INDEX "administrative_boundary_state_mappings_datasetId_stateId_key" ON "administrative_boundary_state_mappings"("datasetId", "stateId");
CREATE INDEX "administrative_boundary_state_mappings_datasetId_reviewStatus_idx" ON "administrative_boundary_state_mappings"("datasetId", "reviewStatus");

CREATE TABLE "administrative_boundary_lga_mappings" (
  "id" TEXT NOT NULL,
  "datasetId" TEXT NOT NULL,
  "featureId" TEXT NOT NULL,
  "featureLevel" "AdministrativeBoundaryLevel" NOT NULL DEFAULT 'LGA',
  "stateId" TEXT NOT NULL,
  "lgaId" TEXT NOT NULL,
  "canonicalSnapshotKey" TEXT NOT NULL,
  "reviewStatus" "AdministrativeBoundaryMappingReviewStatus" NOT NULL DEFAULT 'PENDING',
  "mappingMethod" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "administrative_boundary_lga_mappings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "administrative_boundary_lga_mappings_feature_level_check" CHECK ("featureLevel" = 'LGA'),
  CONSTRAINT "administrative_boundary_lga_mappings_snapshot_check" CHECK (length(trim("canonicalSnapshotKey")) > 0),
  CONSTRAINT "administrative_boundary_lga_mappings_method_check" CHECK (length(trim("mappingMethod")) > 0),
  CONSTRAINT "administrative_boundary_lga_mappings_approval_check" CHECK ("reviewStatus" <> 'APPROVED' OR ("reviewedByUserId" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
  CONSTRAINT "administrative_boundary_lga_mappings_dataset_fkey" FOREIGN KEY ("datasetId") REFERENCES "administrative_boundary_datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_lga_mappings_feature_fkey" FOREIGN KEY ("featureId", "datasetId", "featureLevel") REFERENCES "administrative_boundary_features"("id", "datasetId", "level") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_lga_mappings_state_fkey" FOREIGN KEY ("stateId") REFERENCES "states"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_lga_mappings_lga_state_fkey" FOREIGN KEY ("lgaId", "stateId") REFERENCES "lgas"("id", "stateId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "administrative_boundary_lga_mappings_reviewer_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "administrative_boundary_lga_mappings_datasetId_featureId_key" ON "administrative_boundary_lga_mappings"("datasetId", "featureId");
CREATE UNIQUE INDEX "administrative_boundary_lga_mappings_datasetId_lgaId_key" ON "administrative_boundary_lga_mappings"("datasetId", "lgaId");
CREATE INDEX "administrative_boundary_lga_mappings_datasetId_reviewStatus_idx" ON "administrative_boundary_lga_mappings"("datasetId", "reviewStatus");
CREATE INDEX "administrative_boundary_lga_mappings_stateId_idx" ON "administrative_boundary_lga_mappings"("stateId");
