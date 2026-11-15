CREATE TYPE "HubCustodyPackageEventType" AS ENUM ('OPENED', 'CLOSED');

CREATE TABLE "hub_custody_package_events" (
  "id" TEXT NOT NULL, "eventType" "HubCustodyPackageEventType" NOT NULL,
  "intakeAttributionId" TEXT NOT NULL, "openingEventId" TEXT, "handoverId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL, "deliveryLegId" TEXT NOT NULL, "hubPointId" TEXT NOT NULL,
  "partnerId" TEXT, "packageId" TEXT NOT NULL, "actorUserId" TEXT NOT NULL,
  "eventAt" TIMESTAMP(3) NOT NULL, "fromPartyType" "CustodyPartyType" NOT NULL, "fromPartyId" TEXT NOT NULL,
  "toPartyType" "CustodyPartyType" NOT NULL, "toPartyId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_custody_package_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hub_custody_package_events_shape_check" CHECK (
    ("eventType" = 'OPENED' AND "openingEventId" IS NULL AND "handoverId" IS NOT NULL AND "toPartyType" = 'HUB' AND "toPartyId" = "hubPointId")
    OR ("eventType" = 'CLOSED' AND "openingEventId" IS NOT NULL AND "handoverId" IS NOT NULL AND "fromPartyType" = 'HUB' AND "fromPartyId" = "hubPointId")
  )
);
CREATE UNIQUE INDEX "hub_custody_package_events_attribution_type_key" ON "hub_custody_package_events"("intakeAttributionId", "eventType");
CREATE UNIQUE INDEX "hub_custody_package_events_opening_key" ON "hub_custody_package_events"("openingEventId");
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Custody event references a missing intake package attribution.' USING ERRCODE = '23503';
  END IF;
  IF attribution."decision" <> 'ACCEPTED' OR attribution."parcelBookingId" <> NEW."parcelBookingId"
    OR attribution."hubPointId" <> NEW."hubPointId" OR attribution."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR attribution."packageId" <> NEW."packageId" OR NEW."eventAt" < attribution."recordedAt" THEN
    RAISE EXCEPTION 'Custody event must match an accepted intake package attribution.' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO handover FROM "custody_handovers" WHERE "id" = NEW."handoverId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Custody event references a missing handover.' USING ERRCODE = '23503';
  END IF;
  IF handover."status" <> 'CONFIRMED' OR handover."parcelBookingId" <> NEW."parcelBookingId"
    OR handover."deliveryLegId" <> NEW."deliveryLegId" OR handover."hubPointId" IS DISTINCT FROM NEW."hubPointId"
    OR handover."confirmedByUserId" IS NULL OR handover."confirmedByUserId" <> NEW."actorUserId" OR handover."confirmedAt" IS NULL
    OR NEW."fromPartyType" IS DISTINCT FROM handover."fromPartyType"
    OR NEW."fromPartyId" IS DISTINCT FROM handover."fromPartyId"
    OR NEW."toPartyType" IS DISTINCT FROM handover."toPartyType"
    OR NEW."toPartyId" IS DISTINCT FROM handover."toPartyId"
    OR NEW."eventAt" <> handover."confirmedAt" THEN
    RAISE EXCEPTION 'Custody event must match the confirmed handover, actor and event time.' USING ERRCODE = '23514';
  END IF;
  IF NEW."eventType" = 'OPENED' THEN
    IF handover."toPartyType" <> 'HUB' OR handover."toPartyId" <> NEW."hubPointId" OR NEW."openingEventId" IS NOT NULL THEN
      RAISE EXCEPTION 'Opening event must match the confirmed receiving hub handover.' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT * INTO opening FROM "hub_custody_package_events" WHERE "id" = NEW."openingEventId";
    IF NOT FOUND OR opening."eventType" <> 'OPENED' OR opening."intakeAttributionId" <> NEW."intakeAttributionId"
      OR opening."parcelBookingId" <> NEW."parcelBookingId"
      OR opening."hubPointId" <> NEW."hubPointId" OR opening."partnerId" IS DISTINCT FROM NEW."partnerId"
      OR opening."packageId" <> NEW."packageId" OR handover."fromPartyType" <> 'HUB'
      OR handover."fromPartyId" <> NEW."hubPointId" OR NEW."eventAt" < opening."eventAt" THEN
      RAISE EXCEPTION 'Closing event must close its matching open package custody event.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "hub_custody_package_events_integrity" BEFORE INSERT OR UPDATE OR DELETE ON "hub_custody_package_events" FOR EACH ROW EXECUTE FUNCTION enforce_hub_custody_package_event_integrity();
