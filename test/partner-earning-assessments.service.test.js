import test from "node:test";
import assert from "node:assert/strict";
import { assessReceivingAttributions, assessCustodyClosingEvents } from "../src/modules/partner-pricing/partner-earning-assessments.service.js";

const eventAt = new Date("2026-11-15T18:00:00.000Z");
const identity = {
  id: "identity-1", partnerId: "partner-1", revision: 1, beneficiaryType: "REGISTERED_ENTITY",
  legalName: "Receiving Partner Ltd", registrationType: "CAC", registrationReference: "RC-123",
  verificationEvidenceReference: "admin-evidence-1", verifiedByUserId: "admin-1",
  verifiedAt: new Date("2026-11-01T00:00:00.000Z"), effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
};
const revision = {
  id: "agreement-revision-1", agreementId: "agreement-1", version: 1, partnerId: "partner-1",
  beneficiaryIdentityRevisionId: identity.id, reference: "PARTNER-AGREEMENT-1", currency: "NGN",
  effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), effectiveUntil: null,
  commissionBps: 500, termsSnapshot: { receiving: "per accepted package" },
  approvedByUserId: "admin-1", approvedAt: new Date("2026-11-01T00:00:00.000Z"),
  agreement: { id: "agreement-1", status: "ACTIVE", currency: "NGN", reference: "PARTNER-AGREEMENT-1" },
  beneficiaryIdentityRevision: identity,
};
const rate = {
  id: "rate-1", rateCardId: "card-1", serviceCategory: "RECEIVING",
  serviceUnit: "PER_ACCEPTED_PACKAGE", unitAmountMinor: 101n, hubPointId: null,
  packageCategory: "BOX", minWeightGrams: 1, maxWeightGrams: 5000,
};
const attribution = {
  id: "attribution-1", intakeRecordId: "intake-1", parcelBookingId: "booking-1",
  hubPointId: "hub-1", partnerId: "partner-1", packageId: "package-1",
  decision: "ACCEPTED", recordedByUserId: "operator-1", recordedAt: eventAt,
  intakeRecord: { id: "intake-1", deliveryLegId: "leg-1", hubPoint: { id: "hub-1", status: "ACTIVE", partnerId: "partner-1" } },
  package: { id: "package-1", parcelBookingId: "booking-1", packageSequence: 1, packageCategory: "BOX", weightGrams: 1000 },
  partner: { id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" },
};
function transaction({ attributions = [attribution], revisions = [revision], rates = [rate] } = {}) {
  const created = [];
  let agreementRevisionWhere;
  return {
    created,
    get agreementRevisionWhere() { return agreementRevisionWhere; },
    tx: {
      hubIntakePackageAttribution: { findMany: async () => attributions },
      partnerAgreementRevision: { findMany: async ({ where }) => { agreementRevisionWhere = where; return revisions; } },
      partnerHubServiceRateCard: { findMany: async () => [{
        id: "card-1", agreementId: "agreement-1", version: 1, currency: "NGN",
        publishedAt: new Date("2026-11-01T00:00:00.000Z"),
        effectiveFrom: new Date("2026-11-01T00:00:00.000Z"), effectiveUntil: null, rates,
      }] },
      partnerEarningAssessment: { createMany: async ({ data }) => { created.push(...data); return { count: data.length }; } },
    },
  };
}

test("assesses one accepted package using event-time beneficiary, agreement and rate snapshots", async () => {
  const { tx, created } = transaction();
  const result = await assessReceivingAttributions({ tx, attributionIds: [attribution.id], assessedAt: eventAt });
  assert.deepEqual(result, { assessed: 1, skipped: 0 });
  assert.equal(created.length, 1);
  assert.equal(created[0].grossEntitlementMinor, 101n);
  assert.equal(created[0].commissionAmountMinor, 5n);
  assert.equal(created[0].commissionBps, 500);
  assert.equal(created[0].quantity, 1n);
  assert.equal(created[0].sourceEventAt, eventAt);
  assert.equal(created[0].beneficiarySnapshot.legalName, identity.legalName);
  assert.equal(created[0].agreementSnapshot.agreementRevisionId, revision.id);
  assert.equal(created[0].rateSnapshot.rateId, rate.id);
});

test("fails closed when the accepted attribution has no eligible partner", async () => {
  const ineligible = { ...attribution, partnerId: null, partner: null };
  const { tx, created } = transaction({ attributions: [ineligible] });
  const result = await assessReceivingAttributions({ tx, attributionIds: [attribution.id], assessedAt: eventAt });
  assert.deepEqual(result, { assessed: 0, skipped: 1 });
  assert.equal(created.length, 0);
});

test("fails closed on ambiguous matching rate rows without falling back", async () => {
  const secondRate = { ...rate, id: "rate-2", unitAmountMinor: 999n };
  const { tx, created } = transaction({ rates: [rate, secondRate] });
  const result = await assessReceivingAttributions({ tx, attributionIds: [attribution.id], assessedAt: eventAt });
  assert.deepEqual(result, { assessed: 0, skipped: 1 });
  assert.equal(created.length, 0);
});

test("does not assess rejected or absent source IDs", async () => {
  const { tx, created } = transaction({ attributions: [] });
  const result = await assessReceivingAttributions({ tx, attributionIds: [], assessedAt: eventAt });
  assert.deepEqual(result, { assessed: 0, skipped: 0 });
  assert.equal(created.length, 0);
});

test("agreement revision resolver excludes revisions approved after the source event", async () => {
  const fixture = transaction();
  await assessReceivingAttributions({ tx: fixture.tx, attributionIds: [attribution.id], assessedAt: eventAt });
  assert.deepEqual(fixture.agreementRevisionWhere.approvedAt, { lte: eventAt });
  assert.equal(fixture.created.length, 1);
});


test("assesses one custody earning from its confirmed CLOSED event", async () => {
  const closing = {
    id: "closing-1", eventType: "CLOSED", openingEventId: "opening-1", intakeAttributionId: "attribution-1",
    parcelBookingId: "booking-1", deliveryLegId: "leg-1", hubPointId: "hub-1", partnerId: "partner-1",
    packageId: "package-1", actorUserId: "operator-2", eventAt, fromPartyType: "HUB", fromPartyId: "hub-1",
    toPartyType: "DRIVER", toPartyId: "driver-1", handoverId: "handover-close",
    openingEvent: { id: "opening-1", eventType: "OPENED", intakeAttributionId: "attribution-1",
      parcelBookingId: "booking-1", deliveryLegId: "leg-1", hubPointId: "hub-1", partnerId: "partner-1",
      packageId: "package-1", eventAt: new Date(eventAt.getTime()-60_000), handoverId: "handover-open" },
    handover: { status: "CONFIRMED", confirmedAt: eventAt, confirmedByUserId: "operator-2",
      fromPartyType: "HUB", fromPartyId: "hub-1", toPartyType: "DRIVER", toPartyId: "driver-1" },
    intakeAttribution: attribution,
  };
  const custodyRate = { ...rate, id: "custody-rate", serviceCategory: "CUSTODY",
    serviceUnit: "PER_CUSTODY_INTERVAL_PACKAGE", unitAmountMinor: 20_001n };
  const created = [];
  const tx = {
    hubCustodyPackageEvent: { findMany: async () => [closing] },
    partnerAgreementRevision: { findMany: async () => [revision] },
    partnerHubServiceRateCard: { findMany: async () => [{ id: "card-1", agreementId: "agreement-1",
      version: 1, currency: "NGN", publishedAt: new Date("2026-11-01T00:00:00Z"),
      effectiveFrom: new Date("2026-11-01T00:00:00Z"), rates: [custodyRate] }] },
    partnerEarningAssessment: { createMany: async ({ data }) => { created.push(...data); return { count: data.length }; } },
  };
  const result = await assessCustodyClosingEvents({ tx, openingEventIds: ["opening-1"], assessedAt: eventAt });
  assert.deepEqual(result, { assessed: 1, skipped: 0 });
  assert.equal(created[0].category, "CUSTODY");
  assert.equal(created[0].sourceCustodyClosingEventId, "closing-1");
  assert.equal(created[0].grossEntitlementMinor, 20_001n);
  assert.equal(created[0].commissionAmountMinor, 1_000n);
  assert.equal(created[0].sourceSnapshot.openingEventId, "opening-1");
});
