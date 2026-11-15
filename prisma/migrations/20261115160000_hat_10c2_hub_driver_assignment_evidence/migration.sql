ALTER TABLE "delivery_leg_offers" ADD COLUMN "hubDispatchRequestId" TEXT;

CREATE TABLE "hub_driver_assignment_requests" (
  "id" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "deliveryLegId" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "partnerId" TEXT,
  "operatorUserId" TEXT NOT NULL,
  "hubPointOperatorId" TEXT NOT NULL,
  "operatorRole" "HubOperatorRole" NOT NULL,
  "membershipActiveAtRequest" BOOLEAN NOT NULL,
  "canDispatchAtRequest" BOOLEAN NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_driver_assignment_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hub_driver_assignment_evidence" (
  "id" TEXT NOT NULL,
  "dispatchRequestId" TEXT NOT NULL,
  "offerId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "parcelBookingId" TEXT NOT NULL,
  "deliveryLegId" TEXT NOT NULL,
  "hubPointId" TEXT NOT NULL,
  "partnerId" TEXT,
  "operatorUserId" TEXT NOT NULL,
  "hubPointOperatorId" TEXT NOT NULL,
  "driverProfileId" TEXT NOT NULL,
  "vehicleId" TEXT NOT NULL,
  "assignedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hub_driver_assignment_evidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hub_driver_assignment_evidence_request_key" ON "hub_driver_assignment_evidence"("dispatchRequestId");
CREATE UNIQUE INDEX "hub_driver_assignment_evidence_offer_key" ON "hub_driver_assignment_evidence"("offerId");
CREATE UNIQUE INDEX "hub_driver_assignment_evidence_assignment_key" ON "hub_driver_assignment_evidence"("assignmentId");
CREATE INDEX "hub_driver_assignment_requests_hub_requested_idx" ON "hub_driver_assignment_requests"("hubPointId", "requestedAt");
CREATE INDEX "hub_driver_assignment_requests_partner_requested_idx" ON "hub_driver_assignment_requests"("partnerId", "requestedAt");
CREATE INDEX "hub_driver_assignment_requests_leg_requested_idx" ON "hub_driver_assignment_requests"("deliveryLegId", "requestedAt");
CREATE INDEX "hub_driver_assignment_evidence_partner_assigned_idx" ON "hub_driver_assignment_evidence"("partnerId", "assignedAt");
CREATE INDEX "hub_driver_assignment_evidence_hub_assigned_idx" ON "hub_driver_assignment_evidence"("hubPointId", "assignedAt");
CREATE INDEX "hub_driver_assignment_evidence_booking_leg_idx" ON "hub_driver_assignment_evidence"("parcelBookingId", "deliveryLegId");
CREATE INDEX "delivery_leg_offers_hub_dispatch_request_idx" ON "delivery_leg_offers"("hubDispatchRequestId");

ALTER TABLE "hub_driver_assignment_requests"
  ADD CONSTRAINT "hub_driver_assignment_requests_booking_fkey" FOREIGN KEY ("parcelBookingId") REFERENCES "parcel_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_requests_leg_fkey" FOREIGN KEY ("deliveryLegId") REFERENCES "delivery_legs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_requests_hub_fkey" FOREIGN KEY ("hubPointId") REFERENCES "hub_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_requests_partner_fkey" FOREIGN KEY ("partnerId") REFERENCES "transport_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_requests_operator_fkey" FOREIGN KEY ("operatorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_requests_membership_fkey" FOREIGN KEY ("hubPointOperatorId") REFERENCES "hub_point_operators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "hub_driver_assignment_evidence"
  ADD CONSTRAINT "hub_driver_assignment_evidence_request_fkey" FOREIGN KEY ("dispatchRequestId") REFERENCES "hub_driver_assignment_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_offer_fkey" FOREIGN KEY ("offerId") REFERENCES "delivery_leg_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_assignment_fkey" FOREIGN KEY ("assignmentId") REFERENCES "driver_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_booking_fkey" FOREIGN KEY ("parcelBookingId") REFERENCES "parcel_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_leg_fkey" FOREIGN KEY ("deliveryLegId") REFERENCES "delivery_legs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_hub_fkey" FOREIGN KEY ("hubPointId") REFERENCES "hub_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_partner_fkey" FOREIGN KEY ("partnerId") REFERENCES "transport_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_operator_fkey" FOREIGN KEY ("operatorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_membership_fkey" FOREIGN KEY ("hubPointOperatorId") REFERENCES "hub_point_operators"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_driver_fkey" FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_driver_assignment_evidence_vehicle_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "delivery_leg_offers"
  ADD CONSTRAINT "delivery_leg_offers_hub_dispatch_request_fkey" FOREIGN KEY ("hubDispatchRequestId") REFERENCES "hub_driver_assignment_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION enforce_delivery_leg_offer_hub_dispatch_request_immutability() RETURNS trigger AS $$
BEGIN
  IF OLD."hubDispatchRequestId" IS DISTINCT FROM NEW."hubDispatchRequestId" THEN
    RAISE EXCEPTION 'A delivery-leg offer hub dispatch request reference is immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "delivery_leg_offers_hub_dispatch_request_immutable"
BEFORE UPDATE OF "hubDispatchRequestId" ON "delivery_leg_offers"
FOR EACH ROW EXECUTE FUNCTION enforce_delivery_leg_offer_hub_dispatch_request_immutability();

CREATE FUNCTION enforce_hub_driver_assignment_request_integrity() RETURNS trigger AS $$
DECLARE hub RECORD; membership RECORD; leg RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Hub driver assignment requests are append-only.' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO hub FROM "hub_points" WHERE "id" = NEW."hubPointId";
  SELECT * INTO membership FROM "hub_point_operators" WHERE "id" = NEW."hubPointOperatorId";
  SELECT * INTO leg FROM "delivery_legs" WHERE "id" = NEW."deliveryLegId";
  IF hub."id" IS NULL OR membership."id" IS NULL OR leg."id" IS NULL OR leg."parcelBookingId" <> NEW."parcelBookingId" OR leg."originHubPointId" <> NEW."hubPointId"
    OR hub."status" <> 'ACTIVE' OR hub."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR membership."hubPointId" <> NEW."hubPointId" OR membership."userId" <> NEW."operatorUserId"
    OR membership."isActive" <> TRUE OR membership."canDispatch" <> TRUE
    OR NEW."membershipActiveAtRequest" <> TRUE OR NEW."canDispatchAtRequest" <> TRUE
    OR NEW."operatorRole" IS DISTINCT FROM membership."role"
    OR COALESCE(leg."metadata"->>'pricingSource', '') <> 'PLATFORM_OPERATIONAL_TARIFF'
    OR COALESCE(leg."metadata"->>'requiresOperationalReview', 'false') <> 'true'
    OR COALESCE(leg."metadata"->>'source', '') = 'DRV-05C-D2_HUB_RECOVERY' THEN
    RAISE EXCEPTION 'Hub dispatch request must originate from an active, delegated hub on an eligible HAT delivery leg.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "hub_driver_assignment_requests_integrity"
BEFORE INSERT OR UPDATE OR DELETE ON "hub_driver_assignment_requests"
FOR EACH ROW EXECUTE FUNCTION enforce_hub_driver_assignment_request_integrity();

CREATE FUNCTION enforce_hub_driver_assignment_evidence_integrity() RETURNS trigger AS $$
DECLARE request_row RECORD; offer_row RECORD; assignment_row RECORD; leg RECORD; hub RECORD; membership RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Hub driver assignment evidence is append-only.' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO request_row FROM "hub_driver_assignment_requests" WHERE "id" = NEW."dispatchRequestId";
  SELECT * INTO offer_row FROM "delivery_leg_offers" WHERE "id" = NEW."offerId";
  SELECT * INTO assignment_row FROM "driver_assignments" WHERE "id" = NEW."assignmentId";
  SELECT * INTO leg FROM "delivery_legs" WHERE "id" = NEW."deliveryLegId";
  SELECT * INTO hub FROM "hub_points" WHERE "id" = NEW."hubPointId";
  SELECT * INTO membership FROM "hub_point_operators" WHERE "id" = NEW."hubPointOperatorId";
  IF request_row."id" IS NULL OR offer_row."id" IS NULL OR assignment_row."id" IS NULL OR leg."id" IS NULL OR hub."id" IS NULL OR membership."id" IS NULL THEN
    RAISE EXCEPTION 'Hub assignment evidence references a missing source record.' USING ERRCODE = '23503';
  END IF;
  IF request_row."parcelBookingId" <> NEW."parcelBookingId"
    OR request_row."deliveryLegId" <> NEW."deliveryLegId"
    OR request_row."hubPointId" <> NEW."hubPointId"
    OR request_row."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR request_row."operatorUserId" <> NEW."operatorUserId"
    OR request_row."hubPointOperatorId" <> NEW."hubPointOperatorId"
    OR offer_row."hubDispatchRequestId" <> request_row."id"
    OR offer_row."deliveryLegId" <> NEW."deliveryLegId"
    OR offer_row."driverProfileId" <> NEW."driverProfileId"
    OR offer_row."vehicleId" IS DISTINCT FROM NEW."vehicleId"
    OR offer_row."status" <> 'ACCEPTED'
    OR assignment_row."deliveryLegId" <> NEW."deliveryLegId"
    OR assignment_row."parcelBookingId" <> NEW."parcelBookingId"
    OR assignment_row."driverProfileId" <> NEW."driverProfileId"
    OR assignment_row."vehicleId" <> NEW."vehicleId"
    OR assignment_row."status" <> 'ACCEPTED'
    OR assignment_row."acceptedAt" IS DISTINCT FROM NEW."assignedAt"
    OR NEW."assignedAt" < request_row."requestedAt"
    OR leg."originHubPointId" <> NEW."hubPointId"
    OR hub."status" <> 'ACTIVE'
    OR hub."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR membership."hubPointId" <> NEW."hubPointId"
    OR membership."userId" <> NEW."operatorUserId"
    OR membership."isActive" <> TRUE OR membership."canDispatch" <> TRUE
    OR COALESCE(leg."metadata"->>'source', '') = 'DRV-05C-D2_HUB_RECOVERY' THEN
    RAISE EXCEPTION 'Hub driver assignment evidence must match the authorized request, accepted offer and committed assignment.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "hub_driver_assignment_evidence_integrity"
BEFORE INSERT OR UPDATE OR DELETE ON "hub_driver_assignment_evidence"
FOR EACH ROW EXECUTE FUNCTION enforce_hub_driver_assignment_evidence_integrity();
