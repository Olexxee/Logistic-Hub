CREATE TABLE "hub_public_services" (
  "id" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "serviceType" "ServiceType" NOT NULL,
  "isDiscoverable" BOOLEAN NOT NULL DEFAULT false,
  "acceptsDropOff" BOOLEAN NOT NULL DEFAULT false,
  "supportsCollection" BOOLEAN NOT NULL DEFAULT false,
  "customerInstructions" TEXT,
  "publicNotice" TEXT,
  "unavailableFrom" TIMESTAMP(3),
  "unavailableUntil" TIMESTAMP(3),
  "unavailableNotice" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hub_public_services_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hub_public_services_unavailability_window_check"
    CHECK (("unavailableUntil" IS NULL OR "unavailableFrom" IS NOT NULL) AND ("unavailableUntil" IS NULL OR "unavailableUntil" > "unavailableFrom")),
  CONSTRAINT "hub_public_services_discoverable_action_check"
    CHECK (NOT "isDiscoverable" OR ("acceptsDropOff" OR "supportsCollection"))
);

CREATE UNIQUE INDEX "hub_public_services_hubPointId_serviceType_key"
  ON "hub_public_services"("hubPointId", "serviceType");
CREATE INDEX "hub_public_services_serviceType_isDiscoverable_idx"
  ON "hub_public_services"("serviceType", "isDiscoverable");

ALTER TABLE "hub_public_services"
  ADD CONSTRAINT "hub_public_services_hubPointId_fkey"
  FOREIGN KEY ("hubPointId") REFERENCES "hub_points"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
