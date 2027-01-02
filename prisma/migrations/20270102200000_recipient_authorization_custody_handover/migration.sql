ALTER TABLE "recipient_authorization_challenges"
  ADD COLUMN "custodyHandoverId" TEXT;

CREATE UNIQUE INDEX "recipient_authorization_challenges_custodyHandoverId_key"
  ON "recipient_authorization_challenges"("custodyHandoverId");

ALTER TABLE "recipient_authorization_challenges"
  ADD CONSTRAINT "recipient_authorization_challenges_custodyHandoverId_fkey"
  FOREIGN KEY ("custodyHandoverId") REFERENCES "custody_handovers"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
