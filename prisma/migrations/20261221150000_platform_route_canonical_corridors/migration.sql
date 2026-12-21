ALTER TABLE "platform_route_availability"
  ALTER COLUMN "originServiceZoneId" DROP NOT NULL,
  ALTER COLUMN "destinationServiceZoneId" DROP NOT NULL,
  ADD COLUMN "geographicCorridorId" TEXT;

ALTER TABLE "platform_route_rates"
  ALTER COLUMN "originServiceZoneId" DROP NOT NULL,
  ALTER COLUMN "destinationServiceZoneId" DROP NOT NULL,
  ADD COLUMN "geographicCorridorId" TEXT;

ALTER TABLE "platform_route_availability"
  ADD CONSTRAINT "platform_route_availability_corridor_fkey"
  FOREIGN KEY ("geographicCorridorId") REFERENCES "geographic_corridors"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_route_rates"
  ADD CONSTRAINT "platform_route_rates_corridor_fkey"
  FOREIGN KEY ("geographicCorridorId") REFERENCES "geographic_corridors"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_route_availability"
  ADD CONSTRAINT "platform_route_availability_locator_shape_check"
  CHECK (
    (
      "geographicCorridorId" IS NULL
      AND "originServiceZoneId" IS NOT NULL
      AND "destinationServiceZoneId" IS NOT NULL
    )
    OR
    (
      "geographicCorridorId" IS NOT NULL
      AND "originServiceZoneId" IS NULL
      AND "destinationServiceZoneId" IS NULL
    )
  );

ALTER TABLE "platform_route_rates"
  ADD CONSTRAINT "platform_route_rates_locator_shape_check"
  CHECK (
    (
      "geographicCorridorId" IS NULL
      AND "originServiceZoneId" IS NOT NULL
      AND "destinationServiceZoneId" IS NOT NULL
    )
    OR
    (
      "geographicCorridorId" IS NOT NULL
      AND "originServiceZoneId" IS NULL
      AND "destinationServiceZoneId" IS NULL
    )
  );

CREATE INDEX "platform_route_availability_corridor_idx"
  ON "platform_route_availability" ("geographicCorridorId", "serviceType", "isEnabled");

CREATE UNIQUE INDEX "platform_route_availability_corridor_service_key"
  ON "platform_route_availability" ("geographicCorridorId", "serviceType")
  WHERE "geographicCorridorId" IS NOT NULL;

CREATE INDEX "platform_route_rates_corridor_package_status_idx"
  ON "platform_route_rates" ("geographicCorridorId", "serviceType", "parcelCategory", "status");

CREATE OR REPLACE FUNCTION enforce_platform_route_corridor_service_type()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  corridor_service_type "ServiceType";
BEGIN
  IF NEW."geographicCorridorId" IS NOT NULL THEN
    SELECT "serviceType"
      INTO corridor_service_type
      FROM "geographic_corridors"
      WHERE "id" = NEW."geographicCorridorId";

    IF corridor_service_type IS NULL OR corridor_service_type <> NEW."serviceType" THEN
      RAISE EXCEPTION 'Platform route serviceType must match its geographic corridor serviceType'
        USING ERRCODE = '23514',
              CONSTRAINT = 'platform_route_corridor_service_type_check';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "platform_route_availability_corridor_service_type_trigger"
BEFORE INSERT OR UPDATE OF "geographicCorridorId", "serviceType"
ON "platform_route_availability"
FOR EACH ROW
EXECUTE FUNCTION enforce_platform_route_corridor_service_type();

CREATE TRIGGER "platform_route_rates_corridor_service_type_trigger"
BEFORE INSERT OR UPDATE OF "geographicCorridorId", "serviceType"
ON "platform_route_rates"
FOR EACH ROW
EXECUTE FUNCTION enforce_platform_route_corridor_service_type();
