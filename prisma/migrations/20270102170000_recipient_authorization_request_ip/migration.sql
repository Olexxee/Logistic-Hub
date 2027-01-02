-- Persist a keyed request-IP fingerprint so issuance limits remain effective across API instances.
ALTER TABLE "recipient_authorization_challenges"
  ADD COLUMN "requestIpHash" CHAR(64);

CREATE INDEX "recipient_auth_challenges_ip_created_idx"
  ON "recipient_authorization_challenges"("requestIpHash", "createdAt");

CREATE INDEX "recipient_auth_challenges_contact_created_idx"
  ON "recipient_authorization_challenges"("recipientContactHash", "createdAt");
CREATE INDEX "recipient_auth_challenges_booking_created_idx"
  ON "recipient_authorization_challenges"("parcelBookingId", "createdAt");
CREATE INDEX "recipient_auth_challenges_hub_created_idx"
  ON "recipient_authorization_challenges"("hubPointId", "createdAt");
