ALTER TABLE "integration_quote_sessions"
  ADD COLUMN "pickupStateId" TEXT,
  ADD COLUMN "pickupLgaId" TEXT,
  ADD COLUMN "destinationStateId" TEXT,
  ADD COLUMN "destinationLgaId" TEXT;

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_canonical_endpoints_complete_check"
  CHECK (
    num_nonnulls(
      "pickupStateId",
      "pickupLgaId",
      "destinationStateId",
      "destinationLgaId"
    ) IN (0, 4)
  );

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_pickup_lga_state_fkey"
  FOREIGN KEY ("pickupLgaId", "pickupStateId")
  REFERENCES "lgas"("id", "stateId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_destination_lga_state_fkey"
  FOREIGN KEY ("destinationLgaId", "destinationStateId")
  REFERENCES "lgas"("id", "stateId")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

CREATE INDEX "integration_quote_sessions_pickup_state_lga_idx"
  ON "integration_quote_sessions"("pickupStateId", "pickupLgaId");

CREATE INDEX "integration_quote_sessions_destination_state_lga_idx"
  ON "integration_quote_sessions"("destinationStateId", "destinationLgaId");
