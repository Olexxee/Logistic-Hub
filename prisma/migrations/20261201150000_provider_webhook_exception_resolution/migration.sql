ALTER TABLE "provider_webhook_events"
ADD COLUMN "resolved_at" TIMESTAMP(3),
ADD COLUMN "resolved_by_user_id" TEXT,
ADD COLUMN "resolution_note" TEXT;

CREATE INDEX "provider_webhook_events_resolved_at_received_at_idx"
ON "provider_webhook_events"("resolved_at", "received_at");

ALTER TABLE "provider_webhook_events"
ADD CONSTRAINT "provider_webhook_events_resolved_by_user_id_fkey"
FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
