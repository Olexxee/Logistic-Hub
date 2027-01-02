-- Booking-scoped, hub-scoped accountless recipient authorization challenges.
-- Secrets are stored only as HMAC digests. The plaintext code exists only in
-- the encrypted email outbox payload while delivery is pending.
CREATE UNIQUE INDEX "parcel_bookings_id_recipient_hub_key"
  ON "parcel_bookings" ("id", "recipientHubPointId");

CREATE UNIQUE INDEX "delivery_legs_id_booking_destination_hub_key"
  ON "delivery_legs" ("id", "parcelBookingId", "destinationHubPointId");

CREATE TABLE "recipient_authorization_challenges" (
  "id" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "deliveryLegId" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "initiatedByUserId" TEXT NOT NULL,
  "action" VARCHAR(64) NOT NULL DEFAULT 'RECIPIENT_HUB_COLLECTION',
  "sequence" INTEGER NOT NULL,
  "recipientContactHash" CHAR(64) NOT NULL,
  "codeHash" CHAR(64) NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING_DELIVERY',
  "emailDeliveryStatus" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "emailProviderMessageId" TEXT,
  "emailErrorCode" VARCHAR(80),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "maxAttempts" INTEGER NOT NULL,
  "failedAttempts" INTEGER NOT NULL DEFAULT 0,
  "resendCount" INTEGER NOT NULL DEFAULT 0,
  "lastSentAt" TIMESTAMP(3),
  "verifiedAt" TIMESTAMP(3),
  "consumedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "recipient_authorization_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recipient_auth_challenges_sequence_positive_check" CHECK ("sequence" > 0),
  CONSTRAINT "recipient_auth_challenges_attempts_valid_check" CHECK ("maxAttempts" > 0 AND "failedAttempts" >= 0 AND "failedAttempts" <= "maxAttempts"),
  CONSTRAINT "recipient_auth_challenges_resends_nonnegative_check" CHECK ("resendCount" >= 0),
  CONSTRAINT "recipient_auth_challenges_expiry_check" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "recipient_auth_challenges_status_check" CHECK ("status" IN ('PENDING_DELIVERY', 'ACTIVE', 'VERIFIED', 'CONSUMED', 'EXPIRED', 'REVOKED', 'LOCKED', 'DELIVERY_FAILED')),
  CONSTRAINT "recipient_auth_challenges_email_status_check" CHECK ("emailDeliveryStatus" IN ('PENDING', 'ACCEPTED', 'FAILED')),
  CONSTRAINT "recipient_auth_challenges_action_check" CHECK ("action" = 'RECIPIENT_HUB_COLLECTION'),
  CONSTRAINT "recipient_auth_challenges_booking_hub_fkey"
    FOREIGN KEY ("parcelBookingId", "hubPointId")
    REFERENCES "parcel_bookings"("id", "recipientHubPointId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "recipient_auth_challenges_leg_booking_hub_fkey"
    FOREIGN KEY ("deliveryLegId", "parcelBookingId", "hubPointId")
    REFERENCES "delivery_legs"("id", "parcelBookingId", "destinationHubPointId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "recipient_auth_challenges_hub_fkey"
    FOREIGN KEY ("hubPointId") REFERENCES "hub_points"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "recipient_auth_challenges_initiator_fkey"
    FOREIGN KEY ("initiatedByUserId") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "recipient_auth_challenges_scope_sequence_key"
  ON "recipient_authorization_challenges"("parcelBookingId", "deliveryLegId", "action", "sequence");
CREATE INDEX "recipient_auth_challenges_booking_scope_status_idx"
  ON "recipient_authorization_challenges"("parcelBookingId", "deliveryLegId", "hubPointId", "status");
CREATE INDEX "recipient_auth_challenges_hub_status_expiry_idx"
  ON "recipient_authorization_challenges"("hubPointId", "status", "expiresAt");
CREATE INDEX "recipient_auth_challenges_status_expiry_idx"
  ON "recipient_authorization_challenges"("status", "expiresAt");

ALTER TABLE "recipient_authorization_challenges"
  ADD COLUMN "deliveryVersion" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "recipient_auth_challenges_delivery_version_positive_check" CHECK ("deliveryVersion" > 0);

CREATE TABLE "recipient_authorization_delivery_attempts" (
  "id" TEXT NOT NULL,
  "challengeId" TEXT NOT NULL,
  "recipientContactHash" CHAR(64) NOT NULL,
  "deliveryVersion" INTEGER NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveryStatus" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "providerMessageId" TEXT,
  "errorCode" VARCHAR(80),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "recipient_authorization_delivery_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recipient_auth_delivery_version_positive_check" CHECK ("deliveryVersion" > 0),
  CONSTRAINT "recipient_auth_delivery_status_check" CHECK ("deliveryStatus" IN ('PENDING', 'ACCEPTED', 'FAILED', 'SUPERSEDED')),
  CONSTRAINT "recipient_auth_delivery_challenge_fkey"
    FOREIGN KEY ("challengeId") REFERENCES "recipient_authorization_challenges"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "recipient_auth_delivery_challenge_version_key"
  ON "recipient_authorization_delivery_attempts"("challengeId", "deliveryVersion");
CREATE INDEX "recipient_auth_delivery_contact_requested_idx"
  ON "recipient_authorization_delivery_attempts"("recipientContactHash", "requestedAt");
CREATE INDEX "recipient_auth_delivery_challenge_requested_idx"
  ON "recipient_authorization_delivery_attempts"("challengeId", "requestedAt");
