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
