import test from "node:test";
import assert from "node:assert/strict";
import { decryptJobPayload } from "../src/shared/jobs/outbox-crypto.js";
import { createRecipientAuthorizationService, RECIPIENT_AUTHORIZATION_POLICY } from "../src/modules/custody/recipient-authorization.service.js";
import { hashRecipientAuthorizationContact, hashRecipientAuthorizationCode } from "../src/modules/custody/recipient-authorization.crypto.js";

const hmacSecret = "recipient-authorization-test-secret-at-least-32";
const encryptionKey = Buffer.alloc(32, 9).toString("base64");
const now = new Date("2027-01-02T15:00:00.000Z");

function fixture({ attempts = [], activeChallenge = null, handover = null, collectionEnabled = true } = {}) {
  const state = {
    attempts: [...attempts],
    challenge: activeChallenge,
    outbox: [],
    audits: [],
    challenges: [],
    handover,
    closingEvents: [],
    openEvents: [{ id: "open_event_1", intakeAttributionId: "attribution_1", packageId: "package_1" }],
    blockingCase: null,
    bookingEvents: [],
    dispositionUpdates: [],
  };
  const intake = {
    id: "intake_1",
    parcelBookingId: "booking_1",
    deliveryLegId: "leg_1",
    hubPointId: "hub_1",
    intakeRecordId: "intake_1",
    status: "RECEIVED",
    packageAttributions: [{ id: "attribution_1", packageId: "package_1", decision: "ACCEPTED" }],
    disposition: null,
    driverAssignmentHubRecovery: null,
    parcelBooking: {
      id: "booking_1", publicReference: "LH-PCL-001", senderId: "sender_1", integrationClientId: null, status: "IN_TRANSIT",
      paymentStatus: "SUCCEEDED", recipientHandoffMode: "HUB_COLLECTION",
      recipientHubPointId: "hub_1", recipientIsSender: false,
      recipientEmail: "Recipient@Example.com",
    },
    deliveryLeg: {
      id: "leg_1", parcelBookingId: "booking_1", sequence: 3,
      status: "COMPLETED", destinationHubPointId: "hub_1",
      originHubPointId: "hub_0", type: "INTERSTATE_TRANSPORT",
    },
  };
  const hub = { id: "hub_1", name: "Ife Collection Hub", status: "ACTIVE", supportsCollection: true };
  const tx = {
    $queryRaw: async () => [],
    user: { findUnique: async () => ({ id: "operator_1", status: "ACTIVE", emailVerifiedAt: now }) },
    hubPoint: { findUnique: async () => hub },
    hubPublicService: { findUnique: async () => ({ supportsCollection: collectionEnabled }) },
    hubPointOperator: { findUnique: async () => ({ id: "membership_1", isActive: true, role: "OPERATOR" }) },
    hubIntakeDisposition: {
      update: async input => { state.dispositionUpdates.push(input); return input.data; },
    },
    hubIntakeRecord: {
      findUnique: async () => intake,
      findFirst: async () => ({ id: intake.id }),
      update: async ({ data }) => { Object.assign(intake, data); return intake; },
    },
    deliveryLeg: { findFirst: async () => ({ id: "leg_1", sequence: 3 }) },
    parcelBookingPackage: { count: async () => intake.packageAttributions.length },
    hubCustodyPackageEvent: {
      findMany: async () => state.openEvents,
      createMany: async ({ data }) => { state.closingEvents.push(...data); return { count: data.length }; },
    },
    custodyHandover: {
      create: async ({ data }) => { state.handover = data; return data; },
      findUnique: async ({ where }) => state.handover?.id === where.id ? state.handover : null,
    },
    parcelBooking: {
      update: async ({ data }) => { Object.assign(intake.parcelBooking, data); return intake.parcelBooking; },
    },
    bookingEvent: {
      create: async ({ data }) => { state.bookingEvents.push(data); return data; },
    },
    operationalCase: { findFirst: async () => state.blockingCase },
    recipientAuthorizationChallenge: {
      findFirst: async ({ where }) => {
        if (where.status?.in) return state.challenge && where.status.in.includes(state.challenge.status) ? state.challenge : null;
        return state.challenges.at(-1) ?? state.challenge;
      },
      findUnique: async () => state.challenge,
      create: async ({ data }) => {
        state.challenge = { ...data, createdAt: now };
        state.challenges.push(state.challenge);
        return state.challenge;
      },
      update: async ({ data }) => {
        const next = { ...data };
        if (next.resendCount?.increment) next.resendCount = (state.challenge.resendCount ?? 0) + next.resendCount.increment;
        state.challenge = { ...state.challenge, ...next };
        return state.challenge;
      },
      updateMany: async ({ where, data }) => {
        if (!state.challenge || state.challenge.id !== where.id) return { count: 0 };
        if (where.status && state.challenge.status !== where.status) return { count: 0 };
        if (where.failedAttempts !== undefined && state.challenge.failedAttempts !== where.failedAttempts) return { count: 0 };
        if (where.consumedAt === null && state.challenge.consumedAt != null) return { count: 0 };
        if (where.custodyHandoverId === null && state.challenge.custodyHandoverId != null) return { count: 0 };
        Object.assign(state.challenge, data);
        return { count: 1 };
      },

    },
    recipientAuthorizationDeliveryAttempt: {
      count: async ({ where }) => state.attempts.filter(item =>
        item.recipientContactHash === where.recipientContactHash
        && item.requestedAt >= where.requestedAt.gte).length,
      findFirst: async () => [...state.attempts].sort((a, b) => b.requestedAt - a.requestedAt)[0] ?? null,
      countRecentBookingAttempts: async () => 0,
      countRecentHubAttempts: async () => 0,
      countRecentIpAttempts: async () => 0,
      create: async ({ data }) => { state.attempts.push(data); return data; },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const item of state.attempts) {
          if (item.challengeId === where.challengeId
            && item.deliveryVersion < where.deliveryVersion.lt
            && where.deliveryStatus.in.includes(item.deliveryStatus)) {
            Object.assign(item, data);
            count += 1;
          }
        }
        return { count };
      },
    },
    outboxJob: {
      upsert: async input => {
        state.outbox.push(input);
        return { id: `outbox_${state.outbox.length}`, status: "PENDING" };
      },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { state.audits.push(data); return data; },
    },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  let currentTime = now;
  let nextCode = 12345;
  const service = createRecipientAuthorizationService({
    prismaClient,
    hmacSecret,
    encryptionKey,
    clock: () => currentTime,
    codeGenerator: () => String(nextCode++).padStart(6, "0"),
    custodyAssessment: async () => ({ assessed: 0, skipped: 0 }),
  });
  return { service, state, intake, setTime(value) { currentTime = value; } };
}

test("recipient collection challenge policy is fixed at the approved limits", () => {
  assert.deepEqual(RECIPIENT_AUTHORIZATION_POLICY, {
    challengeLifetimeMs: 300000,
    maxIncorrectAttempts: 5,
    resendCooldownMs: 60000,
    maxSendsPerRecipientPerHour: 3,
    maxSendsPerBookingPerHour: 5,
    maxSendsPerHubPerHour: 60,
    maxSendsPerIpPerHour: 10,
  });
});

test("issue queues an encrypted code only after final hub intake and custody readiness checks", async () => {
  const { service, state } = fixture();
  const result = await service.issueRecipientAuthorization({
    hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1", requestIp: "198.51.100.7",
  });
  const payload = decryptJobPayload(state.outbox[0].create.encryptedPayload, encryptionKey);
  assert.equal(result.status, "PENDING_DELIVERY");
  assert.equal(state.challenge.intakeRecordId, "intake_1");
  assert.equal(result.deliveryStatus, "PENDING");
  assert.equal(result.expiresAt.getTime(), now.getTime() + 300000);
  assert.equal(payload.text.includes("012345"), true);
  assert.equal(payload.to, "recipient@example.com");
  assert.equal(payload.recipientAuthorizationDeliveryVersion, 1);
  assert.equal(state.challenge.codeHash.includes("012345"), false);
  assert.equal(state.challenge.recipientContactHash.includes("recipient"), false);
  assert.equal(JSON.stringify(result).includes("recipient@example.com"), false);
  assert.equal(state.attempts.length, 1);
  assert.equal(state.attempts[0].requestIpHash.length, 64);
  assert.equal(state.attempts[0].requestIpHash.includes("198.51.100.7"), false);
  assert.equal(state.outbox[0].create.idempotencyKey, `recipient-hub-collection-${state.attempts[0].id}`);
  assert.equal(state.audits[0].action, "RECIPIENT_HUB_COLLECTION_CODE_QUEUED");
});

test("recipient send limit counts attempts across challenges in the rolling hour", async () => {
  const contactHash = hashRecipientAuthorizationContact({ email: "recipient@example.com", secret: hmacSecret });
  const attempts = [0, 1, 2].map(index => ({
    id: `old_${index}`, recipientContactHash: contactHash,
    requestedAt: new Date(now.getTime() - 120000 - index * 1000),
  }));
  const { service } = fixture({ attempts });
  await assert.rejects(
    service.issueRecipientAuthorization({ hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1" }),
    error => error.code === "RECIPIENT_AUTHORIZATION_SEND_RATE_LIMITED" && error.statusCode === 429,
  );
});

test("recipient resend cooldown applies across bookings and challenges", async () => {
  const contactHash = hashRecipientAuthorizationContact({ email: "recipient@example.com", secret: hmacSecret });
  const attempts = [{
    id: "recent", recipientContactHash: contactHash,
    requestedAt: new Date(now.getTime() - 30000),
  }];
  const { service } = fixture({ attempts });
  await assert.rejects(
    service.issueRecipientAuthorization({ hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1" }),
    error => error.code === "RECIPIENT_AUTHORIZATION_RESEND_COOLDOWN"
      && error.details.retryAfterSeconds === 30,
  );
});

test("resend rotates the code, advances delivery version and supersedes older queued attempts", async () => {
  const { service, state, setTime } = fixture();
  const issued = await service.issueRecipientAuthorization({
    hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1",
  });
  const originalHash = state.challenge.codeHash;
  setTime(new Date(now.getTime() + 61000));
  const resent = await service.resendRecipientAuthorization({ challengeId: issued.challengeId, userId: "operator_1" });
  assert.equal(resent.status, "PENDING_DELIVERY");
  assert.equal(state.challenge.deliveryVersion, 2);
  assert.equal(state.challenge.resendCount, 1);
  assert.notEqual(state.challenge.codeHash, originalHash);
  assert.equal(state.attempts.length, 2);
  assert.equal(state.attempts[0].deliveryStatus, "SUPERSEDED");
  assert.equal(state.attempts[1].deliveryVersion, 2);
  assert.notEqual(state.outbox[0].create.idempotencyKey, state.outbox[1].create.idempotencyKey);
  assert.equal(resent.expiresAt.getTime(), now.getTime() + 61000 + 300000);
});

function activeChallenge({ failedAttempts = 0, expiresAt = new Date(now.getTime() + 300000), email = "recipient@example.com" } = {}) {
  return {
    id: "challenge_verify_1",
    parcelBookingId: "booking_1",
    deliveryLegId: "leg_1",
    hubPointId: "hub_1",
    intakeRecordId: "intake_1",
    action: "RECIPIENT_HUB_COLLECTION",
    sequence: 1,
    recipientContactHash: hashRecipientAuthorizationContact({ email, secret: hmacSecret }),
    codeHash: hashRecipientAuthorizationCode({ challengeId: "challenge_verify_1", code: "012345", secret: hmacSecret }),
    status: "ACTIVE",
    emailDeliveryStatus: "ACCEPTED",
    expiresAt,
    maxAttempts: 5,
    failedAttempts,
    deliveryVersion: 1,
    verifiedAt: null,
    consumedAt: null,
    custodyHandoverId: null,
  };
}

test("correct code verifies recipient authorization but does not release custody", async () => {
  const challenge = activeChallenge();
  const { service, state } = fixture({ activeChallenge: challenge });
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "012345",
  });
  assert.equal(result.recipientAuthorizationVerified, true);
  assert.equal(result.custodyReleased, false);
  assert.equal(result.replay, false);
  assert.equal(result.challenge.status, "VERIFIED");
  assert.equal(state.challenge.status, "VERIFIED");
  assert.equal(state.audits.at(-1).action, "RECIPIENT_AUTHORIZATION_VERIFIED");
});

test("the fifth incorrect code locks the challenge and returns no remaining attempts", async () => {
  const challenge = activeChallenge({ failedAttempts: 4 });
  const { service, state } = fixture({ activeChallenge: challenge });
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "999999",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_LOCKED");
  assert.equal(result.remainingAttempts, 0);
  assert.equal(state.challenge.failedAttempts, 5);
  assert.equal(state.challenge.status, "LOCKED");
  assert.equal(state.audits.at(-1).action, "RECIPIENT_AUTHORIZATION_LOCKED");
});

test("an incorrect code increments the bounded attempt counter", async () => {
  const challenge = activeChallenge({ failedAttempts: 1 });
  const { service, state } = fixture({ activeChallenge: challenge });
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "999999",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_CODE_INVALID");
  assert.equal(result.remainingAttempts, 3);
  assert.equal(state.challenge.failedAttempts, 2);
  assert.equal(state.challenge.status, "ACTIVE");
});

test("verification expires a code and leaves hub custody untouched", async () => {
  const challenge = activeChallenge({ expiresAt: new Date(now.getTime() - 1) });
  const { service, state } = fixture({ activeChallenge: challenge });
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_EXPIRED");
  assert.equal(state.challenge.status, "EXPIRED");
  assert.equal(state.audits.at(-1).action, "RECIPIENT_AUTHORIZATION_EXPIRED");
});

test("verification revokes a code if the parcel is no longer in received hub custody", async () => {
  const challenge = activeChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.status = "RELEASED";
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(state.challenge.status, "REVOKED");
  assert.equal(state.audits.at(-1).action, "RECIPIENT_AUTHORIZATION_REVOKED_CUSTODY_CHANGED");
});

test("verification revokes a code when the recipient email snapshot no longer matches", async () => {
  const challenge = activeChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.parcelBooking.recipientEmail = "changed@example.com";
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED");
  assert.equal(state.challenge.status, "REVOKED");
});

function verifiedChallenge() {
  return { ...activeChallenge(), status: "VERIFIED", verifiedAt: now };
}

test("recipient hub release atomically closes package custody, consumes authorization and completes the booking", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id,
    userId: "operator_1",
    recipientPresent: true,
    conditionAtRelease: "Parcel sealed and undamaged at handover.",
    conditionAtReceipt: "Recipient accepted parcel in good condition.",
  });
  assert.equal(result.custodyReleased, true);
  assert.equal(result.replay, false);
  assert.equal(result.bookingStatus, "COMPLETED");
  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(state.challenge.status, "CONSUMED");
  assert.equal(state.challenge.custodyHandoverId, state.handover.id);
  assert.equal(state.challenge.consumedAt.getTime(), now.getTime());
  assert.equal(state.handover.fromPartyType, "HUB");
  assert.equal(state.handover.toPartyType, "RECIPIENT");
  assert.equal(state.handover.toPartyId.startsWith("ACCOUNTLESS_RECIPIENT:"), true);
  assert.equal(state.closingEvents.length, 1);
  assert.equal(state.closingEvents[0].openingEventId, "open_event_1");
  assert.equal(state.closingEvents[0].toPartyType, "RECIPIENT");
  assert.equal(intake.status, "RELEASED");
  assert.equal(intake.parcelBooking.status, "COMPLETED");
  assert.equal(state.bookingEvents[0].eventType, "RECIPIENT_HUB_COLLECTION_CONFIRMED");
  assert.equal(state.audits.some(item => item.action === "RECIPIENT_AUTHORIZATION_CONSUMED"), true);
});

test("recipient hub release replay returns the existing handover without closing custody twice", async () => {
  const challenge = { ...verifiedChallenge(), status: "CONSUMED", consumedAt: now, custodyHandoverId: "handover_1" };
  const handover = {
    id: "handover_1", parcelBookingId: "booking_1", deliveryLegId: "leg_1", hubPointId: "hub_1",
    fromPartyType: "HUB", toPartyType: "RECIPIENT", status: "CONFIRMED", confirmedAt: now,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  };
  const { service, state, intake } = fixture({ activeChallenge: challenge, handover, collectionEnabled: false });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.replay, true);
  assert.equal(result.handover.id, "handover_1");
  assert.equal(state.closingEvents.length, 0);
  assert.equal(state.bookingEvents.length, 0);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient hub release fails closed when authorization has not been verified", async () => {
  const challenge = activeChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_NOT_VERIFIED");
  assert.equal(state.handover, null);
  assert.equal(state.closingEvents.length, 0);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient hub release expires verified authorization before any custody mutation", async () => {
  const challenge = { ...verifiedChallenge(), expiresAt: new Date(now.getTime() - 1) };
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_EXPIRED");
  assert.equal(state.challenge.status, "EXPIRED");
  assert.equal(state.handover, null);
  assert.equal(state.closingEvents.length, 0);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient hub release revokes authorization if the recipient contact snapshot changed", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.parcelBooking.recipientEmail = "changed@example.com";
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED");
  assert.equal(state.challenge.status, "REVOKED");
  assert.equal(state.handover, null);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient hub release requires an explicit physical-presence attestation", async () => {
  const challenge = verifiedChallenge();
  const { service, state } = fixture({ activeChallenge: challenge });
  await assert.rejects(
    service.releaseRecipientCollection({
      challengeId: challenge.id, userId: "operator_1", recipientPresent: false,
      conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
    }),
    error => error.code === "RECIPIENT_PRESENCE_CONFIRMATION_REQUIRED" && error.statusCode === 400,
  );
  assert.equal(state.handover, null);
});

test("recipient hub release rejects a booking that is not operationally in transit", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.parcelBooking.status = "PICKED_UP";
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(state.challenge.status, "REVOKED");
  assert.equal(state.handover, null);
});

test("self-recipient hub release records the sender account as recipient party", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.parcelBooking.recipientIsSender = true;
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.custodyReleased, true);
  assert.equal(state.handover.toPartyId, "sender_1");
  assert.equal(state.handover.evidence.recipientAuthorization.recipientIsSender, true);
});

test("recipient hub release closes every accepted package custody interval", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.packageAttributions.push({ id: "attribution_2", packageId: "package_2", decision: "ACCEPTED" });
  state.openEvents.push({ id: "open_event_2", intakeAttributionId: "attribution_2", packageId: "package_2" });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.custodyReleased, true);
  assert.equal(state.closingEvents.length, 2);
  assert.deepEqual(state.closingEvents.map(item => item.openingEventId).sort(), ["open_event_1", "open_event_2"]);
  assert.deepEqual(state.closingEvents.map(item => item.packageId).sort(), ["package_1", "package_2"]);
});

test("recipient hub release remains blocked by an unresolved operational case", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  state.blockingCase = { id: "case_1", type: "DAMAGED_PARCEL", status: "OPEN" };
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "HUB_OPERATIONAL_CASE_OPEN");
  assert.equal(state.challenge.status, "VERIFIED");
  assert.equal(state.handover, null);
  assert.equal(state.closingEvents.length, 0);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient hub release rejects an intake different from the challenge's persisted scope", async () => {
  const challenge = { ...verifiedChallenge(), intakeRecordId: "another_intake" };
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(state.challenge.status, "REVOKED");
  assert.equal(state.handover, null);
  assert.equal(intake.status, "RECEIVED");
});

test("recipient code verification revokes a challenge whose exact intake scope no longer matches", async () => {
  const challenge = activeChallenge();
  challenge.intakeRecordId = "another_intake";
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  const result = await service.verifyRecipientAuthorization({
    challengeId: challenge.id, userId: "operator_1", code: "012345",
  });
  assert.equal(result.blocker, "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD");
  assert.equal(state.challenge.status, "REVOKED");
  assert.equal(intake.status, "RECEIVED");
});

test("recipient authorization requires the Parcel Delivery public service to support collection", async () => {
  const { service } = fixture({ collectionEnabled: false });
  await assert.rejects(
    service.issueRecipientAuthorization({
      hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1",
    }),
    error => error.code === "HUB_COLLECTION_NOT_ENABLED" && error.statusCode === 409,
  );
});

test("recipient hub release closes an approved intake disposition", async () => {
  const challenge = verifiedChallenge();
  const { service, state, intake } = fixture({ activeChallenge: challenge });
  intake.disposition = { id: "disposition_1", status: "ROUTE_APPROVED" };
  const result = await service.releaseRecipientCollection({
    challengeId: challenge.id, userId: "operator_1", recipientPresent: true,
    conditionAtRelease: "sealed", conditionAtReceipt: "accepted",
  });
  assert.equal(result.custodyReleased, true);
  assert.equal(state.dispositionUpdates.length, 1);
  assert.equal(state.dispositionUpdates[0].where.id, "disposition_1");
  assert.equal(state.dispositionUpdates[0].data.status, "RELEASED");
  assert.equal(state.dispositionUpdates[0].data.releasedByUserId, "operator_1");
});


test("recipient authorization status returns a safe challenge projection", async () => {
  const challenge = {
    id: "challenge_1", intakeRecordId: "intake_1", status: "ACTIVE",
    emailDeliveryStatus: "ACCEPTED", expiresAt: new Date(now.getTime() + 240000),
    failedAttempts: 1, maxAttempts: 5, verifiedAt: null, consumedAt: null,
    deliveryVersion: 2, recipientContactHash: "hash-a", codeHash: "hash-b",
  };
  const { service, state } = fixture({ activeChallenge: challenge });
  state.attempts.push({ id: "attempt_1", challengeId: "challenge_1", requestedAt: new Date(now.getTime() - 30000) });
  const result = await service.getRecipientAuthorizationStatus({
    hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1",
  });
  assert.equal(result.challenge.id, "challenge_1");
  assert.equal(result.challenge.status, "ACTIVE");
  assert.equal(result.challenge.deliveryStatus, "ACCEPTED");
  assert.equal(result.resendAfterSeconds, 30);
  assert.equal(JSON.stringify(result).includes("hash-a"), false);
  assert.equal(JSON.stringify(result).includes("hash-b"), false);
});

test("recipient authorization status returns an empty state when no challenge exists", async () => {
  const { service } = fixture();
  const result = await service.getRecipientAuthorizationStatus({
    hubPointId: "hub_1", intakeRecordId: "intake_1", userId: "operator_1",
  });
  assert.deepEqual(result, { challenge: null, resendAfterSeconds: 0 });
});
