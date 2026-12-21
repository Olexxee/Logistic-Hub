ALTER TABLE "integration_quote_sessions"
  ADD COLUMN "pickup_state_id" TEXT,
  ADD COLUMN "pickup_lga_id" TEXT,
  ADD COLUMN "destination_state_id" TEXT,
  ADD COLUMN "destination_lga_id" TEXT;

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_canonical_endpoints_complete_check"
  CHECK (
    num_nonnulls(
      "pickup_state_id",
      "pickup_lga_id",
      "destination_state_id",
      "destination_lga_id"
    ) IN (0, 4)
  );

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_pickup_lga_state_fkey"
  FOREIGN KEY ("pickup_lga_id", "pickup_state_id")
  REFERENCES "lgas"("id", "state_id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

ALTER TABLE "integration_quote_sessions"
  ADD CONSTRAINT "integration_quote_sessions_destination_lga_state_fkey"
  FOREIGN KEY ("destination_lga_id", "destination_state_id")
  REFERENCES "lgas"("id", "state_id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

CREATE INDEX "integration_quote_sessions_pickup_state_lga_idx"
  ON "integration_quote_sessions"("pickup_state_id", "pickup_lga_id");

CREATE INDEX "integration_quote_sessions_destination_state_lga_idx"
  ON "integration_quote_sessions"("destination_state_id", "destination_lga_id");
