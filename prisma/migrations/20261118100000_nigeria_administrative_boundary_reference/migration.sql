CREATE TYPE "AdministrativeBoundaryLevel" AS ENUM ('STATE', 'LGA');
CREATE TABLE "administrative_boundary_datasets" (
"id" TEXT NOT NULL,"sourceKey" TEXT NOT NULL,"sourceVersion" TEXT NOT NULL,"sourceName" TEXT NOT NULL,"sourceUrl" TEXT,
"license" TEXT NOT NULL,"attribution" TEXT NOT NULL,"retrievedAt" TIMESTAMP(3) NOT NULL,"manifest" JSONB NOT NULL,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
CONSTRAINT "administrative_boundary_datasets_pkey" PRIMARY KEY ("id"));
CREATE TABLE "administrative_boundary_features" (
"id" TEXT NOT NULL,"datasetId" TEXT NOT NULL,"level" "AdministrativeBoundaryLevel" NOT NULL,"sourceFeatureId" TEXT NOT NULL,
"sourceName" TEXT NOT NULL,"sourceCode" TEXT,"parentSourceName" TEXT,"parentSourceCode" TEXT,"geometry" JSONB NOT NULL,
"geometrySha256" TEXT NOT NULL,"validationStatus" TEXT NOT NULL DEFAULT 'STRUCTURE_VALIDATED',
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
CONSTRAINT "administrative_boundary_features_pkey" PRIMARY KEY ("id"),
CONSTRAINT "administrative_boundary_features_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "administrative_boundary_datasets"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "administrative_boundary_datasets_sourceKey_sourceVersion_key" ON "administrative_boundary_datasets"("sourceKey","sourceVersion");
CREATE INDEX "administrative_boundary_datasets_sourceKey_retrievedAt_idx" ON "administrative_boundary_datasets"("sourceKey","retrievedAt");
CREATE UNIQUE INDEX "administrative_boundary_features_datasetId_level_sourceFeatureId_key" ON "administrative_boundary_features"("datasetId","level","sourceFeatureId");
CREATE INDEX "administrative_boundary_features_level_parentSourceCode_idx" ON "administrative_boundary_features"("level","parentSourceCode");
CREATE INDEX "administrative_boundary_features_level_sourceCode_idx" ON "administrative_boundary_features"("level","sourceCode");
