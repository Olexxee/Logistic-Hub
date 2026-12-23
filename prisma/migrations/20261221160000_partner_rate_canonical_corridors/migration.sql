ALTER TABLE "partner_rates"
  ALTER COLUMN "originServiceZoneId" DROP NOT NULL,
  ALTER COLUMN "destinationServiceZoneId" DROP NOT NULL,
  ADD COLUMN "geographicCorridorId" TEXT;

ALTER TABLE "partner_rates"
  ADD CONSTRAINT "partner_rates_geographic_corridor_fkey"
  FOREIGN KEY ("geographicCorridorId") REFERENCES "geographic_corridors"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "partner_rates"
  ADD CONSTRAINT "partner_rates_locator_shape_check"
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

CREATE INDEX "partner_rates_corridor_package_active_idx"
  ON "partner_rates" ("geographicCorridorId", "serviceType", "parcelCategory", "isActive");

CREATE OR REPLACE FUNCTION enforce_partner_rate_corridor_service_type()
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

    IF corridor_service_type IS NULL
      OR corridor_service_type <> NEW."serviceType"
      OR NEW."serviceType" <> 'PARCEL_DELIVERY'::"ServiceType" THEN
      RAISE EXCEPTION 'Canonical PartnerRate must be parcel pricing on a matching PARCEL_DELIVERY corridor'
        USING ERRCODE = '23514',
              CONSTRAINT = 'partner_rates_corridor_service_type_check';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "partner_rates_corridor_service_type_trigger"
BEFORE INSERT OR UPDATE OF "geographicCorridorId", "serviceType"
ON "partner_rates"
FOR EACH ROW
EXECUTE FUNCTION enforce_partner_rate_corridor_service_type();
