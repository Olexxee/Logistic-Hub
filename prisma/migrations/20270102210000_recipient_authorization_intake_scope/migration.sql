ALTER TABLE "hub_intake_records"
  ADD CONSTRAINT "hub_intake_records_recipient_auth_scope_key"
  UNIQUE ("id", "parcelBookingId", "deliveryLegId", "hubPointId");

ALTER TABLE "recipient_authorization_challenges"
  ADD COLUMN "intakeRecordId" TEXT;

CREATE INDEX "recipient_auth_challenges_intake_status_idx"
  ON "recipient_authorization_challenges"("intakeRecordId", "status");

ALTER TABLE "recipient_authorization_challenges"
  ADD CONSTRAINT "recipient_auth_challenges_intake_scope_fkey"
  FOREIGN KEY ("intakeRecordId", "parcelBookingId", "deliveryLegId", "hubPointId")
  REFERENCES "hub_intake_records"("id", "parcelBookingId", "deliveryLegId", "hubPointId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
