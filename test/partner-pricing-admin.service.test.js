import test from "node:test";
import assert from "node:assert/strict";
import { createPartnerPricingAdminService } from "../src/modules/partner-pricing/partner-pricing.admin.service.js";

function serviceWith(tx) {
  return createPartnerPricingAdminService({ prismaClient: { ...tx, $transaction: async callback => callback(tx) }, clock: () => new Date("2026-10-30T12:00:00.000Z") });
}

test("partner activation requires VERIFIED status", async () => {
  let updated = false;
  const tx = {
    transportPartner: {
      findUnique: async () => ({ id: "partner-1", status: "PENDING", verificationStatus: "PENDING", verifiedAt: null }),
      update: async () => { updated = true; },
    },
  };
  const result = await serviceWith(tx).setPartnerStatus({ partnerId: "partner-1", input: { status: "ACTIVE" }, actorUserId: "admin-1" });
  assert.equal(result.blocker, "PARTNER_NOT_VERIFIED");
  assert.equal(updated, false);
});

test("partner status transition persists an audit event in the same transaction", async () => {
  const events = [];
  const tx = {
    transportPartner: {
      findUnique: async () => ({ id: "partner-1", status: "PENDING", verificationStatus: "VERIFIED", verifiedAt: null }),
      update: async ({ data }) => ({ id: "partner-1", ...data }),
    },
    transportPartnerMember: { count: async () => 1 },
    operationalAuditEvent: { create: async ({ data }) => { events.push(data); } },
  };
  const result = await serviceWith(tx).setPartnerStatus({ partnerId: "partner-1", input: { status: "ACTIVE" }, actorUserId: "admin-1" });
  assert.equal(result.partner.status, "ACTIVE");
  assert.equal(result.partner.verifiedAt.toISOString(), "2026-10-30T12:00:00.000Z");
  assert.equal(events[0].entityType, "TRANSPORT_PARTNER");
  assert.equal(events[0].action, "PARTNER_STATUS_UPDATED");
  assert.equal(events[0].actorUserId, "admin-1");
});

test("rate-card publishing is blocked when no active rates exist", async () => {
  const tx = {
    partnerRateCard: {
      findUnique: async () => ({
        id: "card-1", status: "DRAFT", effectiveFrom: new Date("2026-10-01T00:00:00Z"), effectiveUntil: null,
        agreement: {
          status: "ACTIVE", effectiveFrom: new Date("2026-10-01T00:00:00Z"), effectiveUntil: null,
          partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
        },
        rates: [],
      }),
    },
  };
  const result = await serviceWith(tx).publishRateCard({ rateCardId: "card-1", actorUserId: "admin-1" });
  assert.equal(result.blocker, "NO_ACTIVE_RATES");
});


test("partner suspension is blocked while assignments are active", async () => {
  const tx = {
    transportPartner: { findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" }) },
    partnerDeliveryAssignment: { count: async () => 1 },
  };
  const result = await serviceWith(tx).setPartnerStatus({ partnerId: "partner-1", input: { status: "SUSPENDED" }, actorUserId: "admin-1" });
  assert.equal(result.blocker, "PARTNER_HAS_ACTIVE_ASSIGNMENTS");
});

test("partner suspension suspends active agreements and audits the dependent transition", async () => {
  const events = [];
  let agreementUpdates = 0;
  let hubUpdates = 0;
  const tx = {
    transportPartner: {
      findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED", verifiedAt: new Date("2026-10-01T00:00:00Z") }),
      update: async ({ data }) => ({ id: "partner-1", ...data }),
    },
    partnerDeliveryAssignment: { count: async () => 0 },
    partnerAgreement: {
      findMany: async () => [{ id: "agreement-1", status: "ACTIVE" }],
      updateMany: async () => { agreementUpdates += 1; return { count: 1 }; },
    },
    hubPoint: {
      findMany: async () => [{ id: "hub-1", status: "ACTIVE" }],
      updateMany: async () => { hubUpdates += 1; return { count: 1 }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { events.push(data); } },
  };
  const result = await serviceWith(tx).setPartnerStatus({
    partnerId: "partner-1",
    input: { status: "SUSPENDED", reason: "Partner compliance review" },
    actorUserId: "admin-1",
  });
  assert.equal(result.partner.status, "SUSPENDED");
  assert.equal(agreementUpdates, 1);
  assert.equal(hubUpdates, 1);
  assert.equal(events.some(event => event.action === "PARTNER_AGREEMENT_SUSPENDED_WITH_PARTNER"), true);
  const hubEvent = events.find(event => event.action === "HUB_SUSPENDED_WITH_PARTNER");
  assert.equal(hubEvent.entityType, "HUB_POINT");
  assert.equal(hubEvent.entityId, "hub-1");
  assert.equal(hubEvent.reason, "Partner compliance review");
  assert.deepEqual(hubEvent.before, { status: "ACTIVE", partnerId: "partner-1" });
  assert.deepEqual(hubEvent.after, { status: "SUSPENDED", partnerId: "partner-1", partnerStatus: "SUSPENDED" });
});

test("partner closure is blocked while agreements remain open", async () => {
  const tx = {
    transportPartner: { findUnique: async () => ({ id: "partner-1", status: "SUSPENDED", verificationStatus: "VERIFIED" }) },
    partnerDeliveryAssignment: { count: async () => 0 },
    transportPartnerMember: { count: async () => 0 },
    partnerAgreement: { count: async () => 1 },
    partnerPayable: { count: async () => 0 },
  };
  const result = await serviceWith(tx).setPartnerStatus({ partnerId: "partner-1", input: { status: "CLOSED" }, actorUserId: "admin-1" });
  assert.equal(result.blocker, "PARTNER_HAS_OPEN_AGREEMENTS");
});


test("partner activation is blocked until an active verified owner exists", async () => {
  let updateCalled = false;
  const tx = {
    transportPartner: {
      findUnique: async () => ({ id: "partner-1", status: "PENDING", verificationStatus: "VERIFIED", verifiedAt: null }),
      update: async () => { updateCalled = true; },
    },
    transportPartnerMember: { count: async () => 0 },
  };
  const result = await serviceWith(tx).setPartnerStatus({
    partnerId: "partner-1", input: { status: "ACTIVE" }, actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "PARTNER_OWNER_REQUIRED");
  assert.equal(updateCalled, false);
});


test("an active partner cannot be moved backwards to PENDING", async () => {
  let updateCalled = false;
  const tx = {
    transportPartner: {
      findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" }),
      update: async () => { updateCalled = true; },
    },
  };
  const result = await serviceWith(tx).setPartnerStatus({
    partnerId: "partner-1", input: { status: "PENDING" }, actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "PARTNER_INVALID_STATUS_TRANSITION");
  assert.equal(updateCalled, false);
});


test("agreement creator cannot activate their own agreement", async () => {
  let agreementUpdated = false;
  let revisionCreated = false;
  let auditCreated = false;
  const tx = {
    $queryRaw: async () => [],
    partnerAgreement: {
      findUnique: async () => ({
        id: "agreement-1", partnerId: "partner-1", status: "DRAFT",
        effectiveFrom: new Date("2026-10-01T00:00:00.000Z"), effectiveUntil: null,
        reference: "AGR-001", currency: "NGN", volumeCommitment: null,
        serviceStandards: null, custodyClaimsTerms: null,
        partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
      }),
      update: async () => { agreementUpdated = true; },
      findFirst: async () => null,
    },
    operationalAuditEvent: {
      findFirst: async () => ({ actorUserId: "admin-creator" }),
      create: async () => { auditCreated = true; },
    },
    partnerAgreementRevision: { create: async () => { revisionCreated = true; } },
  };
  const result = await serviceWith(tx).activateAgreement({
    agreementId: "agreement-1", actorUserId: "admin-creator", reason: "Review",
  });
  assert.equal(result.blocker, "AGREEMENT_CREATOR_CANNOT_APPROVE");
  assert.equal(agreementUpdated, false);
  assert.equal(revisionCreated, false);
  assert.equal(auditCreated, false);
});

test("a different administrator may activate an agreement created by another administrator", async () => {
  const events = [];
  let updated = false;
  const tx = {
    $queryRaw: async () => [],
    partnerAgreement: {
      findUnique: async () => ({
        id: "agreement-1", partnerId: "partner-1", status: "DRAFT",
        effectiveFrom: new Date("2026-10-01T00:00:00.000Z"), effectiveUntil: null,
        reference: "AGR-001", currency: "NGN", volumeCommitment: null,
        serviceStandards: null, custodyClaimsTerms: null,
        partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
      }),
      findFirst: async () => null,
      update: async ({ data }) => { updated = true; return { id: "agreement-1", status: data.status, approvedAt: data.approvedAt }; },
    },
    operationalAuditEvent: {
      findFirst: async () => ({ actorUserId: "admin-creator" }),
      create: async ({ data }) => { events.push(data); },
    },
    partnerBeneficiaryIdentityRevision: {
      findFirst: async () => ({
        id: "beneficiary-1", revision: 1, beneficiaryType: "REGISTERED_ENTITY",
        legalName: "Example Ltd", registrationType: "RC", registrationReference: "123",
        verificationEvidenceReference: "evidence-1", verifiedAt: new Date("2026-10-01T00:00:00Z"),
      }),
    },
    partnerAgreementRevision: { create: async ({ data }) => ({ id: "revision-1", ...data }) },
  };
  const result = await serviceWith(tx).activateAgreement({
    agreementId: "agreement-1", actorUserId: "admin-reviewer", reason: "Independent approval",
  });
  assert.equal(updated, true);
  assert.equal(result.agreement.status, "ACTIVE");
  assert.equal(result.revision.approvedByUserId, "admin-reviewer");
  assert.equal(events.some(event => event.action === "PARTNER_AGREEMENT_ACTIVATED" && event.actorUserId === "admin-reviewer"), true);
});


test("parcel rate-card version allocation locks its agreement before reading the latest version", async () => {
  const calls = [];
  let created;
  const tx = {
    $queryRaw: async () => { calls.push("lock"); return [{ id: "agreement-1" }]; },
    partnerAgreement: { findUnique: async () => { calls.push("agreement"); return { id: "agreement-1", status: "ACTIVE" }; } },
    partnerRateCard: {
      findFirst: async () => { calls.push("latest"); return { version: 4 }; },
      create: async ({ data }) => { calls.push("create"); created = data; return { id: "card-5", ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.push("audit"); return data; } },
  };
  const result = await serviceWith(tx).createRateCard({
    agreementId: "agreement-1", actorUserId: "admin-1",
    input: { currency: "NGN", effectiveFrom: new Date("2026-11-01T00:00:00Z") },
  });
  assert.equal(result.rateCard.version, 5);
  assert.equal(created.version, 5);
  assert.deepEqual(calls, ["lock", "agreement", "latest", "create", "audit"]);
});
