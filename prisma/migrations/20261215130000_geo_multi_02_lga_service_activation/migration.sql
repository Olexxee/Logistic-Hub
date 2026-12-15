CREATE TABLE "lga_service_availability" (
  "serviceZoneId" TEXT NOT NULL,
  "lgaId" TEXT NOT NULL,
  "stateId" TEXT NOT NULL,
  "serviceType" "ServiceType" NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "config" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "lga_service_availability_pkey"
    PRIMARY KEY ("serviceZoneId", "lgaId", "serviceType"),
  CONSTRAINT "lga_service_availability_membership_fkey"
    FOREIGN KEY ("serviceZoneId", "lgaId")
    REFERENCES "service_zone_lgas" ("serviceZoneId", "lgaId")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "lga_service_availability_lookup_idx"
  ON "lga_service_availability" ("stateId", "lgaId", "serviceType", "isEnabled");
