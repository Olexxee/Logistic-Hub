CREATE TABLE "hub_additional_operation_charge_assessments" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "operationType" "HubAdditionalOperationType" NOT NULL,
  "serviceCompletedAt" TIMESTAMP(3) NOT NULL,
  "acceptedShipmentQuoteSnapshot" JSONB NOT NULL,
  "currency" TEXT NOT NULL,
  "customerChargeMinor" BIGINT NOT NULL,
  "platformChargeMinor" BIGINT NOT NULL,
  "totalCustomerChargeMinor" BIGINT NOT NULL,
  "assessedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_additional_operation_charge_assessments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hub_additional_operation_charge_assessment_items" (
  "id" TEXT NOT NULL,
  "assessmentId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "packageId" TEXT NOT NULL,
  "tariffId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "customerChargeMinor" BIGINT NOT NULL,
  "platformChargeMinor" BIGINT NOT NULL,
  "totalCustomerChargeMinor" BIGINT NOT NULL,
  "packageCategorySnapshot" TEXT NOT NULL,
  "weightGramsSnapshot" INTEGER NOT NULL,
  "lengthMmSnapshot" INTEGER,
  "widthMmSnapshot" INTEGER,
  "heightMmSnapshot" INTEGER,
  "tariffSnapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_additional_operation_charge_assessment_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hub_additional_operation_charge_assessments_operationId_parcelBookingId_key"
  ON "hub_additional_operation_charge_assessments"("operationId", "parcelBookingId");
CREATE INDEX "hub_additional_operation_charge_assessments_parcelBookingId_assessedAt_idx"
  ON "hub_additional_operation_charge_assessments"("parcelBookingId", "assessedAt");
CREATE UNIQUE INDEX "hub_additional_operation_charge_assessment_items_assessmentId_packageId_key"
  ON "hub_additional_operation_charge_assessment_items"("assessmentId", "packageId");
CREATE UNIQUE INDEX "hub_additional_operation_charge_assessment_items_operationId_packageId_key"
  ON "hub_additional_operation_charge_assessment_items"("operationId", "packageId");
CREATE INDEX "hub_additional_operation_charge_assessment_items_tariffId_idx"
  ON "hub_additional_operation_charge_assessment_items"("tariffId");

ALTER TABLE "hub_additional_operation_charge_assessments"
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_operationId_parcelBookingId_fkey"
  FOREIGN KEY ("operationId", "parcelBookingId") REFERENCES "hub_additional_operations"("id", "parcelBookingId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "hub_additional_operation_charge_assessment_items"
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_assessmentId_fkey"
  FOREIGN KEY ("assessmentId") REFERENCES "hub_additional_operation_charge_assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_operationId_fkey"
  FOREIGN KEY ("operationId") REFERENCES "hub_additional_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_packageId_fkey"
  FOREIGN KEY ("packageId") REFERENCES "parcel_booking_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_tariffId_fkey"
  FOREIGN KEY ("tariffId") REFERENCES "platform_operational_tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_nonnegative_amounts_check"
  CHECK ("customerChargeMinor" > 0 AND "platformChargeMinor" >= 0 AND "totalCustomerChargeMinor" = "customerChargeMinor" + "platformChargeMinor"),
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_positive_weight_check"
  CHECK ("weightGramsSnapshot" > 0),
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_positive_dimensions_check"
  CHECK (
    ("lengthMmSnapshot" IS NULL OR "lengthMmSnapshot" > 0)
    AND ("widthMmSnapshot" IS NULL OR "widthMmSnapshot" > 0)
    AND ("heightMmSnapshot" IS NULL OR "heightMmSnapshot" > 0)
  );

ALTER TABLE "hub_additional_operation_charge_assessments"
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_nonnegative_amounts_check"
  CHECK ("customerChargeMinor" > 0 AND "platformChargeMinor" >= 0 AND "totalCustomerChargeMinor" = "customerChargeMinor" + "platformChargeMinor"),
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_valid_service_time_check"
  CHECK ("assessedAt" >= "serviceCompletedAt");

-- Charge assessments are immutable evidence snapshots. Corrections require a
-- separately governed reversal/reassessment lifecycle; records are not edited.
CREATE FUNCTION prevent_hub_additional_operation_charge_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Hub additional-operation charge assessments are immutable'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "hub_additional_operation_charge_assessments_immutable"
  BEFORE UPDATE OR DELETE ON "hub_additional_operation_charge_assessments"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_hub_additional_operation_charge_mutation();

CREATE TRIGGER "hub_additional_operation_charge_assessment_items_immutable"
  BEFORE UPDATE OR DELETE ON "hub_additional_operation_charge_assessment_items"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_hub_additional_operation_charge_mutation();

-- Ensure an assessment item belongs to the assessed operation and to a package
-- explicitly attributed to that same operation. Prisma models the individual
-- foreign keys; this trigger enforces the cross-table association invariant.
CREATE FUNCTION validate_hub_additional_operation_charge_item()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "hub_additional_operation_charge_assessments" assessment
    JOIN "hub_additional_operations" operation
      ON operation."id" = assessment."operationId"
     AND operation."parcelBookingId" = assessment."parcelBookingId"
    JOIN "hub_additional_operation_packages" attribution
      ON attribution."hubAdditionalOperationId" = operation."id"
     AND attribution."packageId" = NEW."packageId"
    WHERE assessment."id" = NEW."assessmentId"
      AND operation."id" = NEW."operationId"
  ) THEN
    RAISE EXCEPTION 'Charge assessment item must reference a package attributed to the assessed operation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "hub_additional_operation_charge_assessment_items_valid_attribution"
  BEFORE INSERT ON "hub_additional_operation_charge_assessment_items"
  FOR EACH ROW
  EXECUTE FUNCTION validate_hub_additional_operation_charge_item();

CREATE FUNCTION validate_hub_additional_operation_charge_accepted_quote()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "shipment_quotes" accepted_quote
    WHERE accepted_quote."id" = NEW."acceptedShipmentQuoteSnapshot"->>'id'
      AND accepted_quote."parcelBookingId" = NEW."parcelBookingId"
      AND accepted_quote."status" = 'ACCEPTED'
      AND accepted_quote."acceptedAt" IS NOT NULL
      AND accepted_quote."acceptedAt" < NEW."serviceCompletedAt"
      AND accepted_quote."acceptedAt" = (NEW."acceptedShipmentQuoteSnapshot"->>'acceptedAt')::timestamp
      AND accepted_quote."version" = (NEW."acceptedShipmentQuoteSnapshot"->>'version')::integer
      AND accepted_quote."currency" = NEW."currency"
      AND accepted_quote."currency" = NEW."acceptedShipmentQuoteSnapshot"->>'currency'
      AND accepted_quote."totalCustomerChargeMinor" = (NEW."acceptedShipmentQuoteSnapshot"->>'totalCustomerChargeMinor')::bigint
  ) THEN
    RAISE EXCEPTION 'Charge assessment must preserve the accepted shipment quote that predates the handling operation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "hub_additional_operation_charge_assessments_valid_accepted_quote"
  BEFORE INSERT ON "hub_additional_operation_charge_assessments"
  FOR EACH ROW
  EXECUTE FUNCTION validate_hub_additional_operation_charge_accepted_quote();

CREATE FUNCTION validate_hub_additional_operation_charge_assessment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "hub_additional_operations" operation
    WHERE operation."id" = NEW."operationId"
      AND operation."parcelBookingId" = NEW."parcelBookingId"
      AND operation."hubPointId" = NEW."hubPointId"
      AND operation."operationType" = NEW."operationType"
      AND operation."status" = 'COMPLETED'
      AND operation."completedAt" = NEW."serviceCompletedAt"
      AND operation."authorizedByUserId" IS NOT NULL
      AND operation."authorizedAt" IS NOT NULL
      AND operation."authorizedAt" <= operation."completedAt"
      AND operation."customerAuthorizedByUserId" IS NOT NULL
      AND operation."customerAuthorizedAt" IS NOT NULL
      AND operation."customerAuthorizedAt" <= operation."completedAt"
      AND operation."completedByUserId" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Charge assessment must snapshot a completed and fully authorized matching operation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "hub_additional_operation_charge_assessments_valid_operation"
  BEFORE INSERT ON "hub_additional_operation_charge_assessments"
  FOR EACH ROW
  EXECUTE FUNCTION validate_hub_additional_operation_charge_assessment();

CREATE FUNCTION validate_hub_additional_operation_charge_assessment_totals()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_assessment_id TEXT;
  expected_currency TEXT;
  expected_customer BIGINT;
  expected_platform BIGINT;
  expected_total BIGINT;
  item_count BIGINT;
  item_customer BIGINT;
  item_platform BIGINT;
  item_total BIGINT;
  matching_currency_count BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'hub_additional_operation_charge_assessments' THEN
    target_assessment_id := NEW."id";
  ELSE
    target_assessment_id := NEW."assessmentId";
  END IF;

  SELECT "currency", "customerChargeMinor", "platformChargeMinor", "totalCustomerChargeMinor"
  INTO expected_currency, expected_customer, expected_platform, expected_total
  FROM "hub_additional_operation_charge_assessments"
  WHERE "id" = target_assessment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Charge assessment item references a missing assessment'
      USING ERRCODE = '23503';
  END IF;

  SELECT
    COUNT(*),
    COALESCE(SUM("customerChargeMinor"), 0),
    COALESCE(SUM("platformChargeMinor"), 0),
    COALESCE(SUM("totalCustomerChargeMinor"), 0),
    COUNT(*) FILTER (WHERE "currency" = expected_currency)
  INTO item_count, item_customer, item_platform, item_total, matching_currency_count
  FROM "hub_additional_operation_charge_assessment_items"
  WHERE "assessmentId" = target_assessment_id;

  IF item_count = 0
    OR matching_currency_count <> item_count
    OR item_customer <> expected_customer
    OR item_platform <> expected_platform
    OR item_total <> expected_total
  THEN
    RAISE EXCEPTION 'Charge assessment totals must equal all package assessment items in the same currency'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "hub_additional_operation_charge_assessments_totals_valid"
  AFTER INSERT ON "hub_additional_operation_charge_assessments"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION validate_hub_additional_operation_charge_assessment_totals();

CREATE CONSTRAINT TRIGGER "hub_additional_operation_charge_assessment_items_totals_valid"
  AFTER INSERT ON "hub_additional_operation_charge_assessment_items"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION validate_hub_additional_operation_charge_assessment_totals();

-- Align PostgreSQL's 63-character-truncated object names with Prisma's
-- generated names so migrate diff reports no schema drift.
ALTER TABLE "hub_additional_operation_charge_assessment_items"
  RENAME CONSTRAINT "hub_additional_operation_charge_assessment_items_assessmentId_f"
  TO "hub_additional_operation_charge_assessment_items_assessmen_fkey";
ALTER TABLE "hub_additional_operation_charge_assessment_items"
  RENAME CONSTRAINT "hub_additional_operation_charge_assessment_items_operationId_fk"
  TO "hub_additional_operation_charge_assessment_items_operation_fkey";
ALTER TABLE "hub_additional_operation_charge_assessments"
  RENAME CONSTRAINT "hub_additional_operation_charge_assessments_operationId_parcelB"
  TO "hub_additional_operation_charge_assessments_operationId_pa_fkey";

ALTER INDEX "hub_additional_operation_charge_assessment_items_assessmentId_p"
  RENAME TO "hub_additional_operation_charge_assessment_items_assessment_key";
ALTER INDEX "hub_additional_operation_charge_assessment_items_operationId_pa"
  RENAME TO "hub_additional_operation_charge_assessment_items_operationI_key";
ALTER INDEX "hub_additional_operation_charge_assessments_operationId_parcelB"
  RENAME TO "hub_additional_operation_charge_assessments_operationId_par_key";
ALTER INDEX "hub_additional_operation_charge_assessments_parcelBookingId_ass"
  RENAME TO "hub_additional_operation_charge_assessments_parcelBookingId_idx";
