CREATE TYPE "ServiceZoneCoverageScope" AS ENUM ('STATE_WIDE', 'SELECTED_LGAS');

ALTER TABLE "service_zones"
  ADD COLUMN "coverageScope" "ServiceZoneCoverageScope" NOT NULL DEFAULT 'STATE_WIDE';

-- Preserve the existing single-LGA and State-wide classifications.
-- The legacy lgaId column remains available during the application compatibility period.
UPDATE "service_zones"
SET "coverageScope" = CASE
  WHEN "lgaId" IS NULL THEN 'STATE_WIDE'::"ServiceZoneCoverageScope"
  ELSE 'SELECTED_LGAS'::"ServiceZoneCoverageScope"
END;

CREATE UNIQUE INDEX "service_zones_id_stateId_key"
  ON "service_zones" ("id", "stateId");

CREATE TABLE "service_zone_lgas" (
  "serviceZoneId" TEXT NOT NULL,
  "lgaId" TEXT NOT NULL,
  "stateId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "service_zone_lgas_pkey" PRIMARY KEY ("serviceZoneId", "lgaId"),
  CONSTRAINT "service_zone_lgas_zone_state_fkey"
    FOREIGN KEY ("serviceZoneId", "stateId")
    REFERENCES "service_zones" ("id", "stateId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "service_zone_lgas_lga_state_fkey"
    FOREIGN KEY ("lgaId", "stateId")
    REFERENCES "lgas" ("id", "stateId")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "service_zone_lgas_stateId_lgaId_idx"
  ON "service_zone_lgas" ("stateId", "lgaId");

-- Backfill every existing LGA-specific zone without changing its zone ID,
-- legacy lgaId, geometry, activation state, pricing, or booking references.
INSERT INTO "service_zone_lgas" ("serviceZoneId", "lgaId", "stateId")
SELECT "id", "lgaId", "stateId"
FROM "service_zones"
WHERE "lgaId" IS NOT NULL;
