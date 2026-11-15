CREATE TYPE "HubCustodyPackageEventType" AS ENUM ('OPENED', 'CLOSED');

CREATE TABLE "hub_custody_package_events" (
  "id" TEXT NOT NULL, "eventType" "HubCustodyPackageEventType" NOT NULL,
  "intakeAttributionId" TEXT NOT NULL, "openingEventId" TEXT, "handoverId" TEXT,
  "parcelBookingId" TEXT NOT NULL, "deliveryLegId" TEXT NOT NULL, "hubPointId" TEXT NOT NULL,
  "partnerId" TEXT, "packageId" TEXT NOT NULL, "actorUserId" TEXT NOT NULL,
  "eventAt" TIMESTAMP(3) NOT NULL, "fromPartyType" "CustodyPartyType", "fromPartyId" TEXT,
  "toPartyType" "CustodyPartyType", "toPartyId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_custody_package_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hub_custody_package_events_shape_check" CHECK (
    ("eventType" = 'OPENED' AND "openingEventId" IS NULL AND "handoverId" IS NOT NULL AND "toPartyType" = 'HUB' AND "toPartyId" = "hubPointId")
    OR ("eventType" = 'CLOSED' AND "openingEventId" IS NOT NULL AND "handoverId" IS NOT NULL AND "fromPartyType" = 'HUB' AND "fromPartyId" = "hubPointId")
  )
);
CREATE UNIQUE INDEX "hub_custody_package_events_one_open_idx" ON "hub_custody_package_events"("intakeAttributionId") WHERE "eventType" = 'OPENED';
CREATE UNIQUE INDEX "hub_custody_package_events_one_close_idx" ON "hub_custody_package_events"("openingEventId") WHERE "eventType" = 'CLOSED';
CREATE INDEX "hub_custody_package_events_package_event_idx" ON "hub_custody_package_events"("parcelBookingId", "packageId", "eventAt");
CREATE INDEX "hub_custody_package_events_partner_event_idx" ON "hub_custody_package_events"("partnerId", "eventType", "eventAt");
ALTER TABLE "hub_custody_package_events"
  ADD CONSTRAINT "hub_custody_package_events_attribution_fkey" FOREIGN KEY ("intakeAttributionId") REFERENCES "hub_intake_package_attributions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_custody_package_events_opening_fkey" FOREIGN KEY ("openingEventId") REFERENCES "hub_custody_package_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_custody_package_events_handover_fkey" FOREIGN KEY ("handoverId") REFERENCES "custody_handovers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_custody_package_events_actor_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION enforce_hub_custody_package_event_integrity() RETURNS trigger AS $$
DECLARE attribution RECORD; opening RECORD; handover RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Hub custody package events are append-only.' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO attribution FROM "hub_intake_package_attributions" WHERE "id" = NEW."intakeAttributionId";
  IF NOT FOUND OR attribution."decision" <> 'ACCEPTED' OR attribution."parcelBookingId" <> NEW."parcelBookingId"
    OR attribution."hubPointId" <> NEW."hubPointId" OR attribution."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR attribution."packageId" <> NEW."packageId" THEN
    RAISE EXCEPTION 'Custody event must match an accepted intake package attribution.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO handover FROM "custody_handovers" WHERE "id" = NEW."handoverId";
  IF NOT FOUND OR handover."status" <> 'CONFIRMED' OR handover."parcelBookingId" <> NEW."parcelBookingId"
    OR handover."deliveryLegId" <> NEW."deliveryLegId" THEN
    RAISE EXCEPTION 'Custody event must reference a confirmed matching handover.' USING ERRCODE = '23514';
  END IF;
  IF NEW."eventType" = 'OPENED' THEN
    IF handover."toPartyType" <> 'HUB' OR handover."toPartyId" <> NEW."hubPointId" OR NEW."eventAt" <> handover."confirmedAt" THEN
      RAISE EXCEPTION 'Opening event must match the confirmed receiving hub handover.' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT * INTO opening FROM "hub_custody_package_events" WHERE "id" = NEW."openingEventId";
    IF NOT FOUND OR opening."eventType" <> 'OPENED' OR opening."intakeAttributionId" <> NEW."intakeAttributionId"
      OR opening."parcelBookingId" <> NEW."parcelBookingId" OR opening."deliveryLegId" <> NEW."deliveryLegId"
      OR opening."hubPointId" <> NEW."hubPointId" OR opening."partnerId" IS DISTINCT FROM NEW."partnerId"
      OR opening."packageId" <> NEW."packageId" OR handover."fromPartyType" <> 'HUB'
      OR handover."fromPartyId" <> NEW."hubPointId" OR NEW."eventAt" <> handover."confirmedAt"
      OR NEW."eventAt" < opening."eventAt" THEN
      RAISE EXCEPTION 'Closing event must close its matching open package custody event.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "hub_custody_package_events_integrity" BEFORE INSERT OR UPDATE OR DELETE ON "hub_custody_package_events" FOR EACH ROW EXECUTE FUNCTION enforce_hub_custody_package_event_integrity();
