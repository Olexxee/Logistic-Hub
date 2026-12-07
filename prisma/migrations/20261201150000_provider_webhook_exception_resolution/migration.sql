ALTER TABLE "provider_webhook_events"
ADD COLUMN "resolvedAt" TIMESTAMP(3),
ADD COLUMN "resolvedByUserId" TEXT,
ADD COLUMN "resolutionNote" TEXT;

CREATE INDEX "provider_webhook_events_resolvedAt_receivedAt_idx"
ON "provider_webhook_events"("resolvedAt", "receivedAt");

ALTER TABLE "provider_webhook_events"
ADD CONSTRAINT "provider_webhook_events_resolvedByUserId_fkey"
FOREIGN KEY ("resolvedByUserId") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
