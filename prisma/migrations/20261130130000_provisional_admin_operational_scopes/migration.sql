CREATE TABLE "administrative_boundary_operational_scopes" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "stateId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DISABLED',
    "crosswalkSha256" TEXT NOT NULL,
    "canonicalSnapshotDigest" TEXT NOT NULL,
    "expectedLgaCount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "enabledByUserId" TEXT NOT NULL,
    "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "administrative_boundary_operational_scopes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "administrative_boundary_operational_scopes_status_check" CHECK ("status" IN ('ENABLED', 'DISABLED')),
    CONSTRAINT "administrative_boundary_operational_scopes_expected_lga_count_check" CHECK ("expectedLgaCount" > 0),
    CONSTRAINT "administrative_boundary_operational_scopes_dataset_fkey"
      FOREIGN KEY ("datasetId") REFERENCES "administrative_boundary_datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "administrative_boundary_operational_scopes_state_fkey"
      FOREIGN KEY ("stateId") REFERENCES "states"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "administrative_boundary_operational_scopes_enabler_fkey"
      FOREIGN KEY ("enabledByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "administrative_boundary_operational_scopes_datasetId_stateId_key"
  ON "administrative_boundary_operational_scopes"("datasetId", "stateId");
CREATE INDEX "administrative_boundary_operational_scopes_datasetId_status_idx"
  ON "administrative_boundary_operational_scopes"("datasetId", "status");
CREATE INDEX "administrative_boundary_operational_scopes_stateId_status_idx"
  ON "administrative_boundary_operational_scopes"("stateId", "status");
