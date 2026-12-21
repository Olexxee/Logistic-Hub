-- Canonical endpoints are independent of service-zone polygons and IDs.
-- Endpoint identity is stable and unique: STATE:<stateId> or LGA:<lgaId>.
CREATE TYPE "GeographicEndpointScope" AS ENUM ('STATE', 'LGA');

CREATE TABLE "geographic_endpoints" (
    "id" TEXT NOT NULL,
    "scope" "GeographicEndpointScope" NOT NULL,
    "stateId" TEXT NOT NULL,
    "lgaId" TEXT,
    "canonicalKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "geographic_endpoints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "geographic_endpoints_scope_shape_check" CHECK (
      ("scope" = 'STATE' AND "lgaId" IS NULL AND "canonicalKey" = 'STATE:' || "stateId")
      OR
      ("scope" = 'LGA' AND "lgaId" IS NOT NULL AND "canonicalKey" = 'LGA:' || "lgaId")
    ),
    CONSTRAINT "geographic_endpoints_state_fkey"
      FOREIGN KEY ("stateId") REFERENCES "states"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "geographic_endpoints_lga_state_fkey"
      FOREIGN KEY ("lgaId", "stateId") REFERENCES "lgas"("id", "stateId")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "geographic_endpoints_canonicalKey_key"
  ON "geographic_endpoints"("canonicalKey");
CREATE INDEX "geographic_endpoints_state_scope_idx"
  ON "geographic_endpoints"("stateId", "scope");
CREATE INDEX "geographic_endpoints_lga_idx"
  ON "geographic_endpoints"("lgaId");

CREATE TABLE "geographic_corridors" (
    "id" TEXT NOT NULL,
    "originEndpointId" TEXT NOT NULL,
    "destinationEndpointId" TEXT NOT NULL,
    "serviceType" "ServiceType" NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "allowsLgaFallback" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "geographic_corridors_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "geographic_corridors_distinct_endpoints_check"
      CHECK ("originEndpointId" <> "destinationEndpointId"),
    CONSTRAINT "geographic_corridors_effective_window_check"
      CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt"),
    CONSTRAINT "geographic_corridors_origin_fkey"
      FOREIGN KEY ("originEndpointId") REFERENCES "geographic_endpoints"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "geographic_corridors_destination_fkey"
      FOREIGN KEY ("destinationEndpointId") REFERENCES "geographic_endpoints"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "geographic_corridors_directed_service_key"
  ON "geographic_corridors"("originEndpointId", "destinationEndpointId", "serviceType");
CREATE INDEX "geographic_corridors_effective_idx"
  ON "geographic_corridors"("serviceType", "isEnabled", "startsAt", "endsAt");
CREATE INDEX "geographic_corridors_destination_lookup_idx"
  ON "geographic_corridors"("destinationEndpointId", "serviceType", "isEnabled");
