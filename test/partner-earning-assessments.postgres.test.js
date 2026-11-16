import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { assessReceivingAttributions, assessCustodyClosingEvents } from "../src/modules/partner-pricing/partner-earning-assessments.service.js";

const enabled = process.env.RUN_POSTGRES_INTEGRITY_TESTS === "true";
const prisma = new PrismaClient();
test.after(async () => prisma.$disconnect());

test("PostgreSQL creates one immutable receiving assessment across retries", { skip: !enabled }, async () => {
  const tag = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const start = new Date(Date.now() - 60_000);
  const eventAt = new Date(Date.now() - 1_000);
  const rollback = new Error("ROLLBACK_RECEIVING_ASSESSMENT_FIXTURE");

  try {
    await prisma.$transaction(async tx => {
      const country = await tx.country.create({ data: { code: `T${tag}`, name: `Test Country ${tag}` } });
      const state = await tx.state.create({ data: { countryId: country.id, code: `S${tag}`, name: `Test State ${tag}` } });
      const originZone = await tx.serviceZone.create({ data: { stateId: state.id, code: `O${tag}`, name: `Origin ${tag}` } });
      const destinationZone = await tx.serviceZone.create({ data: { stateId: state.id, code: `D${tag}`, name: `Destination ${tag}` } });
      const admin = await tx.user.create({ data: { fullName: `Assessment Admin ${tag}`, status: "ACTIVE" } });
      const sender = await tx.user.create({ data: { fullName: `Assessment Sender ${tag}`, status: "ACTIVE" } });
      const operator = await tx.user.create({ data: { fullName: `Assessment Operator ${tag}`, status: "ACTIVE" } });
      const partner = await tx.transportPartner.create({
        data: { displayName: `Assessment Partner ${tag}`, status: "ACTIVE", verificationStatus: "VERIFIED", verifiedAt: start },
      });
      const identity = await tx.partnerBeneficiaryIdentityRevision.create({
        data: {
          partnerId: partner.id, revision: 1, beneficiaryType: "REGISTERED_ENTITY",
          legalName: `Assessment Partner Legal ${tag}`, registrationType: "CAC",
          registrationReference: `RC-${tag}`, verificationEvidenceReference: `evidence-${tag}`,
          verifiedByUserId: admin.id, verifiedAt: start, effectiveFrom: start,
        },
      });
      const agreement = await tx.partnerAgreement.create({
        data: {
          partnerId: partner.id, reference: `AGREEMENT-${tag}`, status: "ACTIVE", currency: "NGN",
          effectiveFrom: start, approvedAt: start,
        },
      });
      const agreementRevision = await tx.partnerAgreementRevision.create({
        data: {
          agreementId: agreement.id, version: 1, partnerId: partner.id,
          beneficiaryIdentityRevisionId: identity.id, reference: agreement.reference, currency: "NGN",
          effectiveFrom: agreement.effectiveFrom, effectiveUntil: null,
          commissionBps: 500, termsSnapshot: { receiving: "per accepted package" },
          approvedByUserId: admin.id, approvedAt: start,
        },
      });
      const hub = await tx.hubPoint.create({
        data: {
          partnerId: partner.id, serviceZoneId: destinationZone.id, name: `Assessment Hub ${tag}`,
          address: "Test address", latitude: 6.5, longitude: 3.4, status: "ACTIVE",
        },
      });
      const booking = await tx.parcelBooking.create({
        data: {
          publicReference: `ASSESSMENT-${tag}`, senderId: sender.id,
          pickupServiceZoneId: originZone.id, destinationServiceZoneId: destinationZone.id,
          pickupAddress: "Test pickup", pickupLatitude: 6.5, pickupLongitude: 3.4,
          destinationAddress: "Test destination", destinationLatitude: 6.6, destinationLongitude: 3.5,
          recipientName: "Test Recipient", recipientPhone: "+2348000000000",
          parcelCategory: "BOX", parcelSize: "MEDIUM", connectionFeeMinor: 0n, pricingSnapshot: {},
        },
      });
      const leg = await tx.deliveryLeg.create({
        data: {
          parcelBookingId: booking.id, sequence: 1, type: "HUB_TRANSFER",
          originServiceZoneId: originZone.id, destinationServiceZoneId: destinationZone.id,
        },
      });
      const packageRow = await tx.parcelBookingPackage.create({
        data: { parcelBookingId: booking.id, packageSequence: 1, packageCategory: "BOX", weightGrams: 1000 },
      });
      const intake = await tx.hubIntakeRecord.create({
        data: {
          parcelBookingId: booking.id, deliveryLegId: leg.id, hubPointId: hub.id,
          receivedByUserId: operator.id, status: "RECEIVED", weightGrams: 1000,
          conditionAtReceipt: "Intact",
        },
      });
      const attribution = await tx.hubIntakePackageAttribution.create({
        data: {
          intakeRecordId: intake.id, parcelBookingId: booking.id, hubPointId: hub.id,
          partnerId: partner.id, packageId: packageRow.id, decision: "ACCEPTED",
          recordedByUserId: operator.id, recordedAt: eventAt,
        },
      });
      const card = await tx.partnerHubServiceRateCard.create({
        data: {
          agreementId: agreement.id, version: 1, status: "DRAFT", currency: "NGN",
          effectiveFrom: start, publishedAt: null,
        },
      });
      const rate = await tx.partnerHubServiceRate.create({
        data: {
          rateCardId: card.id, serviceCategory: "RECEIVING", serviceUnit: "PER_ACCEPTED_PACKAGE",
          unitAmountMinor: 10_001n, packageCategory: "BOX", minWeightGrams: 1, maxWeightGrams: 5000,
        },
      });
      const custodyRate = await tx.partnerHubServiceRate.create({ data: {
        rateCardId: card.id, serviceCategory: "CUSTODY", serviceUnit: "PER_CUSTODY_INTERVAL_PACKAGE",
        unitAmountMinor: 20_001n, packageCategory: "BOX", minWeightGrams: 1, maxWeightGrams: 5000,
      } });
      await tx.partnerHubServiceRateCard.update({
        where: { id: card.id }, data: { status: "ACTIVE", publishedAt: start },
      });

      const first = await assessReceivingAttributions({ tx, attributionIds: [attribution.id], assessedAt: eventAt });
      const retry = await assessReceivingAttributions({ tx, attributionIds: [attribution.id], assessedAt: new Date() });
      assert.deepEqual(first, { assessed: 1, skipped: 0 });
      assert.deepEqual(retry, { assessed: 0, skipped: 0 });
      const records = await tx.partnerEarningAssessment.findMany({ where: { sourceReceivingAttributionId: attribution.id } });
      assert.equal(records.length, 1);
      assert.equal(records[0].grossEntitlementMinor, 10_001n);
      assert.equal(records[0].commissionAmountMinor, 500n);
      assert.equal(records[0].commissionBps, 500);
      assert.equal(records[0].beneficiaryIdentityRevisionId, identity.id);
      assert.equal(records[0].agreementRevisionId, agreementRevision.id);
      assert.equal(records[0].rateCardId, card.id);
      assert.equal(records[0].rateId, rate.id);
      const openingAt = new Date(eventAt.getTime() + 1_000), closingAt = new Date(eventAt.getTime() + 2_000);
      const openingHandover = await tx.custodyHandover.create({ data: {
        parcelBookingId: booking.id, deliveryLegId: leg.id, hubPointId: hub.id,
        fromPartyType: "DRIVER", fromPartyId: "driver-source", toPartyType: "HUB", toPartyId: hub.id,
        initiatedByUserId: operator.id, confirmedByUserId: operator.id, status: "CONFIRMED",
        conditionAtRelease: "Intact", conditionAtReceipt: "Intact", confirmedAt: openingAt,
      } });
      const opening = await tx.hubCustodyPackageEvent.create({ data: {
        eventType: "OPENED", intakeAttributionId: attribution.id, handoverId: openingHandover.id,
        parcelBookingId: booking.id, deliveryLegId: leg.id, hubPointId: hub.id, partnerId: partner.id,
        packageId: packageRow.id, actorUserId: operator.id, eventAt: openingAt,
        fromPartyType: "DRIVER", fromPartyId: "driver-source", toPartyType: "HUB", toPartyId: hub.id,
      } });
      const closingHandover = await tx.custodyHandover.create({ data: {
        parcelBookingId: booking.id, deliveryLegId: leg.id, hubPointId: hub.id,
        fromPartyType: "HUB", fromPartyId: hub.id, toPartyType: "DRIVER", toPartyId: "driver-next",
        initiatedByUserId: operator.id, confirmedByUserId: operator.id, status: "CONFIRMED",
        conditionAtRelease: "Intact", conditionAtReceipt: "Intact", confirmedAt: closingAt,
      } });
      const closing = await tx.hubCustodyPackageEvent.create({ data: {
        eventType: "CLOSED", intakeAttributionId: attribution.id, openingEventId: opening.id,
        handoverId: closingHandover.id, parcelBookingId: booking.id, deliveryLegId: leg.id,
        hubPointId: hub.id, partnerId: partner.id, packageId: packageRow.id, actorUserId: operator.id,
        eventAt: closingAt, fromPartyType: "HUB", fromPartyId: hub.id, toPartyType: "DRIVER", toPartyId: "driver-next",
      } });
      const firstCustody = await assessCustodyClosingEvents({ tx, openingEventIds: [opening.id], assessedAt: closingAt });
      const retryCustody = await assessCustodyClosingEvents({ tx, openingEventIds: [opening.id], assessedAt: new Date() });
      assert.deepEqual(firstCustody, { assessed: 1, skipped: 0 });
      assert.deepEqual(retryCustody, { assessed: 0, skipped: 0 });
      const custodyRows = await tx.partnerEarningAssessment.findMany({ where: { sourceCustodyClosingEventId: closing.id } });
      assert.equal(custodyRows.length, 1);
      assert.equal(custodyRows[0].category, "CUSTODY");
      assert.equal(custodyRows[0].grossEntitlementMinor, 20_001n);
      assert.equal(custodyRows[0].commissionAmountMinor, 1_000n);
      assert.equal(custodyRows[0].rateId, custodyRate.id);

      await assert.rejects(
        tx.partnerEarningAssessment.update({ where: { id: records[0].id }, data: { grossEntitlementMinor: 1n } }),
      );
      throw rollback;
    });
  } catch (error) {
    if (error.message !== rollback.message) throw error;
  }
});
