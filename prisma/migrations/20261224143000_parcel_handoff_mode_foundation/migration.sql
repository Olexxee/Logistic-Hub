CREATE TYPE "ParcelSenderHandoffMode" AS ENUM ('ADDRESS_PICKUP', 'HUB_DROP_OFF');
CREATE TYPE "ParcelRecipientHandoffMode" AS ENUM ('DOORSTEP_DELIVERY', 'HUB_COLLECTION');

ALTER TABLE "parcel_bookings"
  ADD COLUMN "senderHandoffMode" "ParcelSenderHandoffMode" NOT NULL DEFAULT 'ADDRESS_PICKUP',
  ADD COLUMN "senderHubPointId" TEXT,
  ADD COLUMN "recipientHandoffMode" "ParcelRecipientHandoffMode" NOT NULL DEFAULT 'DOORSTEP_DELIVERY',
  ADD COLUMN "recipientHubPointId" TEXT;

ALTER TABLE "parcel_bookings"
  ADD CONSTRAINT "parcel_bookings_sender_handoff_hub_fkey"
    FOREIGN KEY ("senderHubPointId") REFERENCES "hub_points"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "parcel_bookings_recipient_handoff_hub_fkey"
    FOREIGN KEY ("recipientHubPointId") REFERENCES "hub_points"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "parcel_bookings_sender_handoff_mode_hub_check"
    CHECK (
      ("senderHandoffMode" = 'ADDRESS_PICKUP' AND "senderHubPointId" IS NULL)
      OR
      ("senderHandoffMode" = 'HUB_DROP_OFF' AND "senderHubPointId" IS NOT NULL)
    ),
  ADD CONSTRAINT "parcel_bookings_recipient_handoff_mode_hub_check"
    CHECK (
      ("recipientHandoffMode" = 'DOORSTEP_DELIVERY' AND "recipientHubPointId" IS NULL)
      OR
      ("recipientHandoffMode" = 'HUB_COLLECTION' AND "recipientHubPointId" IS NOT NULL)
    );

CREATE INDEX "parcel_bookings_sender_hub_point_idx"
  ON "parcel_bookings"("senderHubPointId");
CREATE INDEX "parcel_bookings_recipient_hub_point_idx"
  ON "parcel_bookings"("recipientHubPointId");
