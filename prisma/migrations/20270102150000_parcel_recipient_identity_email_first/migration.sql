-- Add an explicit shipment-recipient identity assertion and a booking-scoped
-- email snapshot. Existing bookings remain compatible: they default to a
-- separate recipient and have no email snapshot until explicitly updated.
ALTER TABLE "parcel_bookings"
  ADD COLUMN "recipientIsSender" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recipientEmail" VARCHAR(320);
