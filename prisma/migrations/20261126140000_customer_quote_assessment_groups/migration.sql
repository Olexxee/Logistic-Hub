ALTER TABLE "shipment_quotes"
ADD COLUMN "assessmentGroupId" TEXT;

CREATE INDEX "shipment_quotes_parcelBookingId_assessmentGroupId_status_idx"
ON "shipment_quotes"("parcelBookingId", "assessmentGroupId", "status");
