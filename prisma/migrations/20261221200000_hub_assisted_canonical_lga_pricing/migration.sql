ALTER TABLE "platform_operational_tariffs"
  ADD COLUMN "geographicEndpointId" TEXT;

ALTER TABLE "platform_operational_tariff_availability"
  ADD COLUMN "geographicEndpointId" TEXT;

ALTER TABLE "platform_driver_payout_rules"
  ALTER COLUMN "serviceZoneId" DROP NOT NULL,
  ADD COLUMN "geographicEndpointId" TEXT;

ALTER TABLE "platform_operational_tariffs"
  DROP CONSTRAINT "platform_operational_tariffs_scope_locator_check",
  ADD CONSTRAINT "platform_operational_tariffs_scope_locator_check" CHECK (
    ("scope" = 'LOCAL_ZONE' AND "serviceZoneId" IS NOT NULL AND "geographicEndpointId" IS NULL
      AND "legType" IN ('LOCAL_PICKUP', 'FINAL_MILE')
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'LOCAL_LGA' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NOT NULL
      AND "legType" IN ('LOCAL_PICKUP', 'FINAL_MILE')
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'HUB_PAIR' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NULL
      AND "legType" = 'INTERSTATE_TRANSPORT'
      AND "originHubPointId" IS NOT NULL AND "destinationHubPointId" IS NOT NULL
      AND "originHubPointId" <> "destinationHubPointId"
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'HUB_HANDLING' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NULL
      AND "legType" IS NULL
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NOT NULL AND "operationType" IS NOT NULL)
  );

ALTER TABLE "platform_operational_tariff_availability"
  DROP CONSTRAINT "platform_operational_tariff_availability_scope_locator_check",
  ADD CONSTRAINT "platform_operational_tariff_availability_scope_locator_check" CHECK (
    ("scope" = 'LOCAL_ZONE' AND "serviceZoneId" IS NOT NULL AND "geographicEndpointId" IS NULL
      AND "legType" IN ('LOCAL_PICKUP', 'FINAL_MILE')
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'LOCAL_LGA' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NOT NULL
      AND "legType" IN ('LOCAL_PICKUP', 'FINAL_MILE')
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'HUB_PAIR' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NULL
      AND "legType" = 'INTERSTATE_TRANSPORT'
      AND "originHubPointId" IS NOT NULL AND "destinationHubPointId" IS NOT NULL
      AND "originHubPointId" <> "destinationHubPointId"
      AND "hubPointId" IS NULL AND "operationType" IS NULL)
    OR
    ("scope" = 'HUB_HANDLING' AND "serviceZoneId" IS NULL AND "geographicEndpointId" IS NULL
      AND "legType" IS NULL
      AND "originHubPointId" IS NULL AND "destinationHubPointId" IS NULL
      AND "hubPointId" IS NOT NULL AND "operationType" IS NOT NULL)
  );

ALTER TABLE "platform_driver_payout_rules"
  ADD CONSTRAINT "platform_driver_payout_rules_locator_check" CHECK (
    "legType" IN ('LOCAL_PICKUP', 'FINAL_MILE')
    AND (
      ("serviceZoneId" IS NOT NULL AND "geographicEndpointId" IS NULL)
      OR ("serviceZoneId" IS NULL AND "geographicEndpointId" IS NOT NULL)
    )
  );

ALTER TABLE "platform_operational_tariffs"
  ADD CONSTRAINT "platform_operational_tariffs_geographicEndpointId_fkey"
  FOREIGN KEY ("geographicEndpointId") REFERENCES "geographic_endpoints"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_operational_tariff_availability"
  ADD CONSTRAINT "platform_operational_tariff_availability_geographicEndpointId_fkey"
  FOREIGN KEY ("geographicEndpointId") REFERENCES "geographic_endpoints"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_driver_payout_rules"
  ADD CONSTRAINT "platform_driver_payout_rules_geographicEndpointId_fkey"
  FOREIGN KEY ("geographicEndpointId") REFERENCES "geographic_endpoints"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "operational_tariffs_geo_endpoint_leg_status_idx"
  ON "platform_operational_tariffs" ("geographicEndpointId", "legType", "status");

CREATE INDEX "operational_availability_geo_endpoint_leg_enabled_idx"
  ON "platform_operational_tariff_availability" ("geographicEndpointId", "legType", "isEnabled");

CREATE INDEX "driver_payout_geo_endpoint_scope_status_idx"
  ON "platform_driver_payout_rules" ("geographicEndpointId", "legType", "parcelCategory", "currency", "status");

CREATE UNIQUE INDEX "platform_operational_tariff_availability_local_lga_unique"
  ON "platform_operational_tariff_availability" ("geographicEndpointId", "legType", "serviceType")
  WHERE "scope" = 'LOCAL_LGA';

CREATE UNIQUE INDEX "platform_driver_payout_rules_geographic_scope_version_key"
  ON "platform_driver_payout_rules" ("geographicEndpointId", "legType", "parcelCategory", "currency", "version");

CREATE OR REPLACE FUNCTION enforce_lga_endpoint_locator()
RETURNS TRIGGER AS $$
DECLARE
  endpoint_scope "GeographicEndpointScope";
BEGIN
  IF NEW."geographicEndpointId" IS NOT NULL THEN
    SELECT "scope" INTO endpoint_scope
    FROM "geographic_endpoints"
    WHERE "id" = NEW."geographicEndpointId";
    IF endpoint_scope IS DISTINCT FROM 'LGA'::"GeographicEndpointScope" THEN
      RAISE EXCEPTION 'geographicEndpointId must reference an LGA endpoint'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER platform_operational_tariffs_lga_endpoint_guard
  BEFORE INSERT OR UPDATE OF "geographicEndpointId", "scope"
  ON "platform_operational_tariffs"
  FOR EACH ROW EXECUTE FUNCTION enforce_lga_endpoint_locator();

CREATE TRIGGER platform_operational_availability_lga_endpoint_guard
  BEFORE INSERT OR UPDATE OF "geographicEndpointId", "scope"
  ON "platform_operational_tariff_availability"
  FOR EACH ROW EXECUTE FUNCTION enforce_lga_endpoint_locator();

CREATE TRIGGER platform_driver_payout_rules_lga_endpoint_guard
  BEFORE INSERT OR UPDATE OF "geographicEndpointId"
  ON "platform_driver_payout_rules"
  FOR EACH ROW EXECUTE FUNCTION enforce_lga_endpoint_locator();
