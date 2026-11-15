CREATE TABLE "hub_additional_operation_charge_assessments" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "operationType" "HubAdditionalOperationType" NOT NULL,
  "serviceCompletedAt" TIMESTAMP(3) NOT NULL,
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

CREATE UNIQUE INDEX "hub_additional_operation_charge_assessments_operationId_key"
  ON "hub_additional_operation_charge_assessments"("operationId");
CREATE UNIQUE INDEX "hub_additional_operation_charge_assessments_id_operationId_key"
  ON "hub_additional_operation_charge_assessments"("id", "operationId");
CREATE INDEX "hub_additional_operation_charge_assessments_parcelBookingId_assessedAt_idx"
  ON "hub_additional_operation_charge_assessments"("parcelBookingId", "assessedAt");
CREATE UNIQUE INDEX "hub_additional_operation_charge_assessment_items_assessmentId_packageId_key"
  ON "hub_additional_operation_charge_assessment_items"("assessmentId", "packageId");
CREATE UNIQUE INDEX "hub_additional_operation_charge_assessment_items_operationId_packageId_key"
  ON "hub_additional_operation_charge_assessment_items"("operationId", "packageId");
CREATE INDEX "hub_additional_operation_charge_assessment_items_tariffId_idx"
  ON "hub_additional_operation_charge_assessment_items"("tariffId");

ALTER TABLE "hub_additional_operation_charge_assessments"
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_operationId_fkey"
  FOREIGN KEY ("operationId") REFERENCES "hub_additional_operations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_parcelBookingId_fkey"
  FOREIGN KEY ("parcelBookingId") REFERENCES "parcel_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "hub_additional_operation_charge_assessment_items"
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_assessmentId_operationId_fkey"
  FOREIGN KEY ("assessmentId", "operationId") REFERENCES "hub_additional_operation_charge_assessments"("id", "operationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_operationId_packageId_fkey"
  FOREIGN KEY ("operationId", "packageId") REFERENCES "hub_additional_operation_packages"("hubAdditionalOperationId", "packageId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_tariffId_fkey"
  FOREIGN KEY ("tariffId") REFERENCES "platform_operational_tariffs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_nonnegative_amounts_check"
  CHECK ("customerChargeMinor" > 0 AND "platformChargeMinor" >= 0 AND "totalCustomerChargeMinor" = "customerChargeMinor" + "platformChargeMinor"),
  ADD CONSTRAINT "hub_additional_operation_charge_assessment_items_positive_weight_check"
  CHECK ("weightGramsSnapshot" > 0);

ALTER TABLE "hub_additional_operation_charge_assessments"
  ADD CONSTRAINT "hub_additional_operation_charge_assessments_nonnegative_amounts_check"
  CHECK ("customerChargeMinor" > 0 AND "platformChargeMinor" >= 0 AND "totalCustomerChargeMinor" = "customerChargeMinor" + "platformChargeMinor");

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
