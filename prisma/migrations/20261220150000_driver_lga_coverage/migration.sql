-- Driver operating coverage is configured independently of service-region
-- activation and LGA service capability. Existing zone coverage is preserved.
CREATE TABLE "driver_lga_coverage" (
  "id" TEXT NOT NULL,
  "driverProfileId" TEXT NOT NULL,
  "lgaId" TEXT NOT NULL,
  "serviceType" "ServiceType" NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "driver_lga_coverage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "driver_lga_coverage_driverProfileId_lgaId_serviceType_key"
  ON "driver_lga_coverage"("driverProfileId", "lgaId", "serviceType");
CREATE INDEX "driver_lga_coverage_lgaId_serviceType_isEnabled_idx"
  ON "driver_lga_coverage"("lgaId", "serviceType", "isEnabled");
CREATE INDEX "driver_lga_coverage_driverProfileId_serviceType_isEnabled_idx"
  ON "driver_lga_coverage"("driverProfileId", "serviceType", "isEnabled");

ALTER TABLE "driver_lga_coverage"
  ADD CONSTRAINT "driver_lga_coverage_driverProfileId_fkey"
  FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "driver_lga_coverage"
  ADD CONSTRAINT "driver_lga_coverage_lgaId_fkey"
  FOREIGN KEY ("lgaId") REFERENCES "lgas"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
