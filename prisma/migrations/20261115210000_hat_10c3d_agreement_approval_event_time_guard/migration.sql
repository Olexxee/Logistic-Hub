-- Prevent assessments from using an agreement revision approved after its source event.
-- The original assessment migration remains immutable; this replaces only its validation function.
CREATE OR REPLACE FUNCTION validate_partner_earning_assessment_insert() RETURNS trigger AS $fn$
DECLARE
  source_row RECORD;
  revision_row RECORD;
  identity_row RECORD;
  card_row RECORD;
  rate_row RECORD;
  package_row RECORD;
BEGIN
  SELECT * INTO revision_row FROM "partner_agreement_revisions"
    WHERE "id" = NEW."agreementRevisionId" FOR SHARE;
  SELECT * INTO identity_row FROM "partner_beneficiary_identity_revisions"
    WHERE "id" = NEW."beneficiaryIdentityRevisionId" FOR SHARE;
  SELECT * INTO card_row FROM "partner_hub_service_rate_cards"
    WHERE "id" = NEW."rateCardId" FOR SHARE;
  SELECT * INTO rate_row FROM "partner_hub_service_rates"
    WHERE "id" = NEW."rateId" FOR SHARE;

  IF revision_row."id" IS NULL OR identity_row."id" IS NULL OR card_row."id" IS NULL OR rate_row."id" IS NULL THEN
    RAISE EXCEPTION 'Earning assessment references incomplete commercial snapshots' USING ERRCODE = 'check_violation';
  END IF;

  IF revision_row."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR identity_row."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR revision_row."beneficiaryIdentityRevisionId" IS DISTINCT FROM NEW."beneficiaryIdentityRevisionId"
    OR card_row."agreementId" IS DISTINCT FROM revision_row."agreementId"
    OR rate_row."rateCardId" IS DISTINCT FROM card_row."id"
    OR card_row."currency" IS DISTINCT FROM NEW."currency"
    OR revision_row."currency" IS DISTINCT FROM NEW."currency"
    OR rate_row."unitAmountMinor" IS DISTINCT FROM NEW."unitAmountMinor"
    OR revision_row."commissionBps" IS DISTINCT FROM NEW."commissionBps" THEN
    RAISE EXCEPTION 'Assessment commercial references do not belong to the same partner, agreement, currency and rate card' USING ERRCODE = 'check_violation';
  END IF;

  IF revision_row."approvedAt" > NEW."sourceEventAt"
    OR revision_row."effectiveFrom" > NEW."sourceEventAt"
    OR (revision_row."effectiveUntil" IS NOT NULL AND revision_row."effectiveUntil" <= NEW."sourceEventAt")
    OR identity_row."effectiveFrom" > NEW."sourceEventAt"
    OR card_row."publishedAt" IS NULL OR card_row."publishedAt" > NEW."sourceEventAt"
    OR card_row."effectiveFrom" > NEW."sourceEventAt"
    OR (card_row."effectiveUntil" IS NOT NULL AND card_row."effectiveUntil" <= NEW."sourceEventAt")
    OR (card_row."retiredAt" IS NOT NULL AND card_row."retiredAt" <= NEW."sourceEventAt") THEN
    RAISE EXCEPTION 'Agreement approval, beneficiary, agreement or published rate card was not effective by the source event time' USING ERRCODE = 'check_violation';
  END IF;

  IF rate_row."serviceCategory" IS DISTINCT FROM NEW."category"
    OR (NEW."category" = 'RECEIVING' AND rate_row."serviceUnit" IS DISTINCT FROM 'PER_ACCEPTED_PACKAGE')
    OR (NEW."category" = 'CUSTODY' AND rate_row."serviceUnit" IS DISTINCT FROM 'PER_CUSTODY_INTERVAL_PACKAGE')
    OR (NEW."category" = 'DRIVER_ASSIGNMENT' AND rate_row."serviceUnit" IS DISTINCT FROM 'PER_QUALIFYING_ASSIGNMENT') THEN
    RAISE EXCEPTION 'Rate row does not match the earning category and canonical service unit' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."sourceReceivingAttributionId" IS NOT NULL THEN
    SELECT a."id", a."decision", a."partnerId", a."parcelBookingId", a."hubPointId",
           a."packageId", a."recordedAt", i."deliveryLegId"
      INTO source_row
      FROM "hub_intake_package_attributions" a
      JOIN "hub_intake_records" i ON i."id" = a."intakeRecordId"
      WHERE a."id" = NEW."sourceReceivingAttributionId" FOR SHARE OF a, i;
    IF source_row."id" IS NULL OR source_row."decision" IS DISTINCT FROM 'ACCEPTED'
      OR source_row."partnerId" IS DISTINCT FROM NEW."partnerId"
      OR source_row."parcelBookingId" IS DISTINCT FROM NEW."parcelBookingId"
      OR source_row."deliveryLegId" IS DISTINCT FROM NEW."deliveryLegId"
      OR source_row."hubPointId" IS DISTINCT FROM NEW."hubPointId"
      OR source_row."packageId" IS DISTINCT FROM NEW."packageId"
      OR source_row."recordedAt" IS DISTINCT FROM NEW."sourceEventAt"
      OR NEW."sourceEvidenceReference" IS DISTINCT FROM source_row."id" THEN
      RAISE EXCEPTION 'Receiving assessment does not match accepted package attribution evidence' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."sourceCustodyClosingEventId" IS NOT NULL THEN
    SELECT e."id", e."eventType", e."openingEventId", e."partnerId", e."parcelBookingId",
           e."deliveryLegId", e."hubPointId", e."packageId", e."eventAt", a."eventType" AS opening_type
      INTO source_row
      FROM "hub_custody_package_events" e
      LEFT JOIN "hub_custody_package_events" a ON a."id" = e."openingEventId"
      WHERE e."id" = NEW."sourceCustodyClosingEventId" FOR SHARE OF e;
    IF source_row."id" IS NULL OR source_row."eventType" IS DISTINCT FROM 'CLOSED'
      OR source_row."openingEventId" IS NULL OR source_row."opening_type" IS DISTINCT FROM 'OPENED'
      OR source_row."partnerId" IS DISTINCT FROM NEW."partnerId"
      OR source_row."parcelBookingId" IS DISTINCT FROM NEW."parcelBookingId"
      OR source_row."deliveryLegId" IS DISTINCT FROM NEW."deliveryLegId"
      OR source_row."hubPointId" IS DISTINCT FROM NEW."hubPointId"
      OR source_row."packageId" IS DISTINCT FROM NEW."packageId"
      OR source_row."eventAt" IS DISTINCT FROM NEW."sourceEventAt"
      OR NEW."sourceEvidenceReference" IS DISTINCT FROM source_row."id" THEN
      RAISE EXCEPTION 'Custody assessment does not match a completed package custody interval' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT e."id", e."partnerId", e."parcelBookingId", e."deliveryLegId", e."hubPointId",
           e."assignedAt", r."requestedAt"
      INTO source_row
      FROM "hub_driver_assignment_evidence" e
      JOIN "hub_driver_assignment_requests" r ON r."id" = e."dispatchRequestId"
      WHERE e."id" = NEW."sourceAssignmentEvidenceId" FOR SHARE OF e, r;
    IF source_row."id" IS NULL OR source_row."partnerId" IS DISTINCT FROM NEW."partnerId"
      OR source_row."parcelBookingId" IS DISTINCT FROM NEW."parcelBookingId"
      OR source_row."deliveryLegId" IS DISTINCT FROM NEW."deliveryLegId"
      OR source_row."hubPointId" IS DISTINCT FROM NEW."hubPointId"
      OR source_row."assignedAt" IS DISTINCT FROM NEW."sourceEventAt"
      OR NEW."sourceEvidenceReference" IS DISTINCT FROM source_row."id" THEN
      RAISE EXCEPTION 'Assignment assessment does not match committed hub assignment evidence' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF rate_row."hubPointId" IS NOT NULL AND rate_row."hubPointId" IS DISTINCT FROM NEW."hubPointId" THEN
    RAISE EXCEPTION 'Hub-scoped rate row does not match the source hub' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."packageId" IS NOT NULL THEN
    SELECT "id", "packageCategory", "weightGrams" INTO package_row
      FROM "parcel_booking_packages"
      WHERE "id" = NEW."packageId" AND "parcelBookingId" = NEW."parcelBookingId" FOR SHARE;
    IF package_row."id" IS NULL
      OR (rate_row."packageCategory" IS NOT NULL AND rate_row."packageCategory" IS DISTINCT FROM package_row."packageCategory")
      OR (rate_row."minWeightGrams" IS NOT NULL AND (package_row."weightGrams" IS NULL OR package_row."weightGrams" < rate_row."minWeightGrams"))
      OR (rate_row."maxWeightGrams" IS NOT NULL AND (package_row."weightGrams" IS NULL OR package_row."weightGrams" > rate_row."maxWeightGrams")) THEN
      RAISE EXCEPTION 'Rate row package category or weight selectors do not match the source package' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF rate_row."packageCategory" IS NOT NULL OR rate_row."minWeightGrams" IS NOT NULL OR rate_row."maxWeightGrams" IS NOT NULL THEN
    RAISE EXCEPTION 'Assignment rates cannot require package selectors' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

