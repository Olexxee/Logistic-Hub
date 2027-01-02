ALTER TABLE "recipient_authorization_delivery_attempts"
  ADD COLUMN "requestIpHash" CHAR(64);

CREATE INDEX "recipient_auth_delivery_ip_requested_idx"
  ON "recipient_authorization_delivery_attempts"("requestIpHash", "requestedAt");
