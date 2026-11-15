-- HAT-09A: attribute additional hub operations to the exact packages processed.
-- Composite foreign keys prevent cross-booking package/operation associations.
ALTER TABLE "parcel_booking_packages"
  ADD CONSTRAINT "parcel_booking_packages_id_parcelBookingId_key"
  UNIQUE ("id", "parcelBookingId");

ALTER TABLE "hub_additional_operations"
  ADD CONSTRAINT "hub_additional_operations_id_parcelBookingId_key"
  UNIQUE ("id", "parcelBookingId");

CREATE TABLE "hub_additional_operation_packages" (
  "hubAdditionalOperationId" TEXT NOT NULL,
  "packageId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "packageCategorySnapshot" TEXT NOT NULL,
  "weightGramsSnapshot" INTEGER NOT NULL,
  "lengthMmSnapshot" INTEGER,
  "widthMmSnapshot" INTEGER,
  "heightMmSnapshot" INTEGER,
  "attributedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_additional_operation_packages_pkey"
    PRIMARY KEY ("hubAdditionalOperationId", "packageId"),
  CONSTRAINT "hub_additional_operation_packages_category_check"
    CHECK (length(trim("packageCategorySnapshot")) > 0),
  CONSTRAINT "hub_additional_operation_packages_weight_check"
    CHECK ("weightGramsSnapshot" > 0),
  CONSTRAINT "hub_additional_operation_packages_dimensions_check"
    CHECK (
      ("lengthMmSnapshot" IS NULL OR "lengthMmSnapshot" > 0)
      AND ("widthMmSnapshot" IS NULL OR "widthMmSnapshot" > 0)
      AND ("heightMmSnapshot" IS NULL OR "heightMmSnapshot" > 0)
    )
);

CREATE INDEX "hub_additional_operation_packages_booking_package_idx"
  ON "hub_additional_operation_packages" ("parcelBookingId", "packageId");

ALTER TABLE "hub_additional_operation_packages"
  ADD CONSTRAINT "hub_additional_operation_packages_operation_booking_fkey"
    FOREIGN KEY ("hubAdditionalOperationId", "parcelBookingId")
    REFERENCES "hub_additional_operations"("id", "parcelBookingId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_packages_package_booking_fkey"
    FOREIGN KEY ("packageId", "parcelBookingId")
    REFERENCES "parcel_booking_packages"("id", "parcelBookingId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Attribution is evidence, not a mutable selection list. Correct a mistaken
-- attribution by cancelling the operation and creating a new idempotent request.
CREATE FUNCTION prevent_hub_additional_operation_package_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Hub additional-operation package attribution is immutable'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "hub_additional_operation_packages_immutable"
  BEFORE UPDATE OR DELETE ON "hub_additional_operation_packages"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_hub_additional_operation_package_mutation();

-- Match Prisma's PostgreSQL-truncated default object names so migrate diff
-- reports no schema drift after applying the committed migration.
ALTER TABLE "hub_additional_operation_packages"
  RENAME CONSTRAINT "hub_additional_operation_packages_operation_booking_fkey"
  TO "hub_additional_operation_packages_hubAdditionalOperationId_fkey";
ALTER TABLE "hub_additional_operation_packages"
  RENAME CONSTRAINT "hub_additional_operation_packages_package_booking_fkey"
  TO "hub_additional_operation_packages_packageId_parcelBookingI_fkey";
ALTER INDEX "hub_additional_operation_packages_booking_package_idx"
  RENAME TO "hub_additional_operation_packages_parcelBookingId_packageId_idx";
