CREATE TYPE "HubIntakePackageDecision" AS ENUM ('ACCEPTED', 'REJECTED');

CREATE UNIQUE INDEX "hub_intake_records_id_parcelBookingId_key"
  ON "hub_intake_records"("id", "parcelBookingId");

CREATE TABLE "hub_intake_package_attributions" (
  "id" TEXT NOT NULL,
  "intakeRecordId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "packageId" TEXT NOT NULL,
  "decision" "HubIntakePackageDecision" NOT NULL,
  "recordedByUserId" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rejectionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "hub_intake_package_attributions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hub_intake_package_attributions_decision_reason_check" CHECK (
    ("decision" = 'REJECTED' AND "rejectionReason" IS NOT NULL AND length(btrim("rejectionReason")) >= 3)
    OR ("decision" = 'ACCEPTED' AND "rejectionReason" IS NULL)
  )
);

CREATE UNIQUE INDEX "hub_intake_pkg_attr_intake_package_key"
  ON "hub_intake_package_attributions"("intakeRecordId", "packageId");
CREATE INDEX "hub_intake_pkg_attr_package_decision_idx"
  ON "hub_intake_package_attributions"("packageId", "decision", "recordedAt");
CREATE INDEX "hub_intake_pkg_attr_booking_decision_idx"
  ON "hub_intake_package_attributions"("parcelBookingId", "decision", "recordedAt");

ALTER TABLE "hub_intake_package_attributions"
  ADD CONSTRAINT "hub_intake_package_attributions_intakeRecordId_parcelBookingId_fkey"
    FOREIGN KEY ("intakeRecordId", "parcelBookingId")
    REFERENCES "hub_intake_records"("id", "parcelBookingId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_intake_package_attributions_packageId_parcelBookingId_fkey"
    FOREIGN KEY ("packageId", "parcelBookingId")
    REFERENCES "parcel_booking_packages"("id", "parcelBookingId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_intake_package_attributions_recordedByUserId_fkey"
    FOREIGN KEY ("recordedByUserId") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_hub_intake_package_attribution_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Hub intake package attribution is immutable; create a separately audited correction instead.'
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "hub_intake_package_attributions_immutable"
  BEFORE UPDATE OR DELETE ON "hub_intake_package_attributions"
  FOR EACH ROW EXECUTE FUNCTION prevent_hub_intake_package_attribution_mutation();
