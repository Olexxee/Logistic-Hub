import test from "node:test";
import assert from "node:assert/strict";
import { createRecipientAuthorizationService } from "../src/modules/custody/recipient-authorization.service.js";
import { hashRecipientAuthorizationCode, hashRecipientAuthorizationContact } from "../src/modules/custody/recipient-authorization.crypto.js";

const secret = "recipient-authorization-test-secret-with-32-plus-characters";
const now = new Date("2027-01-02T12:00:00.000Z");
const policy = {
  ttlSeconds: 300, maxAttempts: 5, resendCooldownSeconds: 60,
  maxSendsPerRecipientPerHour: 3, maxSendsPerBookingPerHour: 5,
  maxSendsPerHubPerHour: 60, maxSendsPerIpPerHour: 10,
};

function baseTx(overrides = {}) {
  const created = [];
  const audits = [];
  const queued = [];
  const tx = {
    $queryRaw: async () => [],
    hubPoint: { findUnique: async () => ({
      id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE", partnerId: null,
      partner: null, serviceZone: { isActive: true, availability: [{ id: "availability_1" }], state: { isActive: true, country: { isActive: true } } },
      publicServices: [{ isDiscoverable: true, supportsCollection: true, unavailableFrom: null, unavailableUntil: null }],
    }) },
    hubPointOperator: { findUnique: async () => ({
      id: "membership_1", isActive: true, role: "OPERATOR",
      user: { status: "ACTIVE", emailVerifiedAt: now },
    }) },
    parcelBooking: { findUnique: async () => ({
      id: "booking_1", publicReference: "LH-REF-1", status: "CONFIRMED",
      paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION",
      recipientHubPointId: "hub_1", recipientEmail: "recipient@example.com",
    }) },
    deliveryLeg: { findMany: async () => [{ id: "leg_1", sequence: 1, status: "COMPLETED", destinationHubPointId: "hub_1" }] },
    hubIntakeRecord: { findFirst: async () => ({ id: "intake_1", status: "RECEIVED" }) },
    recipientAuthorizationChallenge: {
      count: async () => 0,
      findFirst: async () => null,
      updateMany: async () => ({ count: 1 }),
      create: async ({ data }) => { created.push(data); return { ...data, createdAt: now, updatedAt: now }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); return data; } },
    ...overrides,
  };
  return { tx, created, audits, queued };
}

function serviceFor(tx, options = {}) {
  return createRecipientAuthorizationService({
    prismaClient: { $transaction: async callback => callback(tx) },
    emailService: { enqueueInTransaction: async (_tx, message) => { options.queued?.push(message); return { id: "outbox_1", status: "PENDING" }; } },
    hmacSecret: secret, policy, clock: () => now,
    codeGenerator: () => "012345",
  });
}

test("issuance requires an active hub, paid booking and physical hub intake", async () => {
  const { tx, queued } = baseTx();
  tx.hubIntakeRecord.findFirst = async () => null;
  const service = serviceFor(tx, { queued });
  await assert.rejects(
    service.issue({ hubPointId: "hub_1", parcelBookingId: "booking_1", actorUserId: "operator_1", requestIp: "127.0.0.1" }),
    error => error.code === "PARCEL_NOT_RECEIVED_AT_COLLECTION_HUB",
  );
  assert.equal(queued.length, 0);
});

test("issuance snapshots the approved policy, queues the code in the same transaction and never returns it", async () => {
  const { tx, created, audits, queued } = baseTx();
  tx.hubPoint.findUnique = async () => ({ id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE" });
  const service = serviceFor(tx, { queued });
  const result = await service.issue({
    hubPointId: "hub_1", parcelBookingId: "booking_1", actorUserId: "operator_1", requestIp: "127.0.0.1",
  });
  assert.equal(result.challenge.status, "PENDING_DELIVERY");
  assert.equal(result.challenge.maxAttempts, 5);
  assert.equal(result.challenge.expiresAt.getTime(), now.getTime() + 300_000);
  assert.equal(result.challenge.code, undefined);
  assert.equal(created.length, 1);
  assert.equal(created[0].failedAttempts, 0);
  assert.equal(created[0].maxAttempts, 5);
  assert.equal(created[0].requestIpHash.length, 64);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].recipientEmail, "recipient@example.com");
  assert.equal(queued[0].code, "012345");
  assert.equal(audits[0].action, "RECIPIENT_AUTHORIZATION_ISSUED");
});

test("issuance enforces recipient resend cooldown without queueing another message", async () => {
  const { tx, queued } = baseTx();
  tx.recipientAuthorizationChallenge.findFirst = async () => ({
    id: "challenge_old", sequence: 1, status: "LOCKED",
    lastSentAt: new Date(now.getTime() - 20_000),
  });
  const service = serviceFor(tx, { queued });
  const result = await service.issue({
    hubPointId: "hub_1", parcelBookingId: "booking_1", actorUserId: "operator_1", requestIp: "127.0.0.1",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTH_RESEND_COOLDOWN");
  assert.equal(result.retryAfterSeconds, 40);
  assert.equal(queued.length, 0);
});

test("recipient authorization code verification is separate from physical custody release", async () => {
  const challenge = {
    id: "challenge_1", parcelBookingId: "booking_1", deliveryLegId: "leg_1", hubPointId: "hub_1",
    action: "RECIPIENT_HUB_COLLECTION", status: "ACTIVE", emailDeliveryStatus: "ACCEPTED",
    recipientContactHash: hashRecipientAuthorizationContact({ email: "recipient@example.com", secret }),
    codeHash: hashRecipientAuthorizationCode({ challengeId: "challenge_1", code: "012345", secret }),
    expiresAt: new Date(now.getTime() + 300_000), failedAttempts: 0, maxAttempts: 5,
    lastSentAt: now, createdAt: now, verifiedAt: null,
  };
  const updates = [];
  const audits = [];
  const tx = {
    $queryRaw: async () => [],
    hubPoint: { findUnique: async () => ({ id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE", partnerId: "partner_paused", partner: { status: "SUSPENDED", verificationStatus: "REJECTED" }, serviceZone: { isActive: false, availability: [], state: { isActive: false, country: { isActive: false } } }, publicServices: [] }) },
    hubPointOperator: { findUnique: async () => ({ id: "membership_1", isActive: true, role: "OPERATOR", user: { status: "ACTIVE", emailVerifiedAt: now } }) },
    parcelBooking: { findUnique: async () => ({ id: "booking_1", status: "CONFIRMED", paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub_1", recipientEmail: "recipient@example.com" }) },
    deliveryLeg: { findMany: async () => [{ id: "leg_1", sequence: 1, status: "COMPLETED", destinationHubPointId: "hub_1" }] },
    hubIntakeRecord: { findFirst: async () => ({ id: "intake_1", status: "RECEIVED" }) },
    recipientAuthorizationChallenge: {
      findFirst: async () => challenge,
      updateMany: async input => { updates.push(input); return { count: 1 }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { audits.push(data); } },
  };
  const service = serviceFor(tx);
  const result = await service.verify({ hubPointId: "hub_1", challengeId: "challenge_1", actorUserId: "operator_1", code: "012345" });
  assert.equal(result.recipientAuthorizationVerified, true);
  assert.equal(result.custodyReleased, false);
  assert.equal(updates[0].data.status, "VERIFIED");
  assert.equal(audits[0].action, "RECIPIENT_AUTHORIZATION_VERIFIED");
});

test("incorrect codes increment the attempt counter and lock the challenge at the fifth failure", async () => {
  const challenge = {
    id: "challenge_2", parcelBookingId: "booking_1", deliveryLegId: "leg_1", hubPointId: "hub_1",
    action: "RECIPIENT_HUB_COLLECTION", status: "ACTIVE", emailDeliveryStatus: "ACCEPTED",
    codeHash: hashRecipientAuthorizationCode({ challengeId: "challenge_2", code: "012345", secret }),
    expiresAt: new Date(now.getTime() + 300_000), failedAttempts: 4, maxAttempts: 5,
    lastSentAt: now, createdAt: now,
  };
  let update;
  const tx = {
    $queryRaw: async () => [],
    hubPoint: { findUnique: async () => ({ id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE", partnerId: null, partner: null, serviceZone: { isActive: true, availability: [{ id: "availability_1" }], state: { isActive: true, country: { isActive: true } } }, publicServices: [{ isDiscoverable: true, supportsCollection: true, unavailableFrom: null, unavailableUntil: null }] }) },
    hubPointOperator: { findUnique: async () => ({ id: "membership_1", isActive: true, role: "OPERATOR", user: { status: "ACTIVE", emailVerifiedAt: now } }) },
    parcelBooking: { findUnique: async () => ({ id: "booking_1", status: "CONFIRMED", paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub_1", recipientEmail: "recipient@example.com" }) },
    deliveryLeg: { findMany: async () => [{ id: "leg_1", sequence: 1, status: "COMPLETED", destinationHubPointId: "hub_1" }] },
    hubIntakeRecord: { findFirst: async () => ({ id: "intake_1", status: "RECEIVED" }) },
    recipientAuthorizationChallenge: {
      findFirst: async () => challenge,
      updateMany: async input => { update = input; return { count: 1 }; },
    },
    operationalAuditEvent: { create: async () => {} },
  };
  const service = serviceFor(tx);
  const result = await service.verify({ hubPointId: "hub_1", challengeId: "challenge_2", actorUserId: "operator_1", code: "999999" });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_LOCKED");
  assert.equal(update.data.failedAttempts, 5);
  assert.equal(update.data.status, "LOCKED");
});

test("issuance enforces recipient hourly send limit and reports the actual retry time", async () => {
  const { tx, queued } = baseTx();
  const oldest = new Date(now.getTime() - 30 * 60 * 1000);
  tx.recipientAuthorizationChallenge.count = async ({ where }) => where.recipientContactHash ? 3 : 0;
  tx.recipientAuthorizationChallenge.findFirst = async ({ select } = {}) => select?.createdAt ? { createdAt: oldest } : null;
  const service = serviceFor(tx, { queued });
  const result = await service.issue({
    hubPointId: "hub_1", parcelBookingId: "booking_1", actorUserId: "operator_1", requestIp: "127.0.0.1",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTH_RECIPIENT_RATE_LIMIT");
  assert.equal(result.retryAfterSeconds, 1800);
  assert.equal(queued.length, 0);
});

test("verification revokes a challenge when the parcel is no longer in RECEIVED custody at the hub", async () => {
  const challenge = {
    id: "challenge_custody", parcelBookingId: "booking_1", deliveryLegId: "leg_1", hubPointId: "hub_1",
    action: "RECIPIENT_HUB_COLLECTION", status: "ACTIVE", emailDeliveryStatus: "ACCEPTED",
    codeHash: hashRecipientAuthorizationCode({ challengeId: "challenge_custody", code: "012345", secret }),
    expiresAt: new Date(now.getTime() + 300_000), failedAttempts: 0, maxAttempts: 5,
    lastSentAt: now, createdAt: now,
  };
  const updates = [];
  const tx = {
    $queryRaw: async () => [],
    hubPoint: { findUnique: async () => ({
      id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE", partnerId: null, partner: null,
      serviceZone: { isActive: true, availability: [{ id: "availability_1" }], state: { isActive: true, country: { isActive: true } } },
      publicServices: [{ isDiscoverable: true, supportsCollection: true, unavailableFrom: null, unavailableUntil: null }],
    }) },
    hubPointOperator: { findUnique: async () => ({ id: "membership_1", isActive: true, role: "OPERATOR", user: { status: "ACTIVE", emailVerifiedAt: now } }) },
    parcelBooking: { findUnique: async () => ({ id: "booking_1", status: "CONFIRMED", paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub_1", recipientEmail: "recipient@example.com" }) },
    deliveryLeg: { findMany: async () => [{ id: "leg_1", sequence: 1, status: "COMPLETED", destinationHubPointId: "hub_1" }] },
    hubIntakeRecord: { findFirst: async () => null },
    recipientAuthorizationChallenge: {
      findFirst: async () => challenge,
      updateMany: async input => { updates.push(input); return { count: 1 }; },
    },
    operationalAuditEvent: { create: async () => {} },
  };
  const service = serviceFor(tx);
  const result = await service.verify({
    hubPointId: "hub_1", challengeId: "challenge_custody", actorUserId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(updates[0].data.status, "REVOKED");
});

test("verification revokes a challenge when the booking recipient email snapshot changes", async () => {
  const challenge = {
    id: "challenge_contact", parcelBookingId: "booking_1", deliveryLegId: "leg_1", hubPointId: "hub_1",
    action: "RECIPIENT_HUB_COLLECTION", status: "ACTIVE", emailDeliveryStatus: "ACCEPTED",
    recipientContactHash: "0".repeat(64),
    codeHash: hashRecipientAuthorizationCode({ challengeId: "challenge_contact", code: "012345", secret }),
    expiresAt: new Date(now.getTime() + 300_000), failedAttempts: 0, maxAttempts: 5,
    lastSentAt: now, createdAt: now,
  };
  const updates = [];
  const tx = {
    $queryRaw: async () => [],
    hubPoint: { findUnique: async () => ({ id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE" }) },
    hubPointOperator: { findUnique: async () => ({ id: "membership_1", isActive: true, role: "OPERATOR", user: { status: "ACTIVE", emailVerifiedAt: now } }) },
    parcelBooking: { findUnique: async () => ({ id: "booking_1", status: "CONFIRMED", paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub_1", recipientEmail: "new-recipient@example.com" }) },
    deliveryLeg: { findMany: async () => [{ id: "leg_1", sequence: 1, status: "COMPLETED", destinationHubPointId: "hub_1" }] },
    hubIntakeRecord: { findFirst: async () => ({ id: "intake_1", status: "RECEIVED" }) },
    recipientAuthorizationChallenge: {
      findFirst: async () => challenge,
      updateMany: async input => { updates.push(input); return { count: 1 }; },
    },
    operationalAuditEvent: { create: async () => {} },
  };
  const service = serviceFor(tx);
  const result = await service.verify({
    hubPointId: "hub_1", challengeId: "challenge_contact", actorUserId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(updates[0].data.status, "REVOKED");
});
