import { randomUUID } from "node:crypto";
import {
  generateRecipientAuthorizationCode,
  hashRecipientAuthorizationCode,
  hashRecipientAuthorizationContact,
} from "./recipient-authorization.crypto.js";
import { createRecipientAuthorizationEmailService } from "./recipient-authorization-email.service.js";
import { createRecipientAuthorizationRepository } from "./recipient-authorization.repository.js";

export const RECIPIENT_AUTHORIZATION_POLICY = Object.freeze({
  challengeLifetimeMs: 5 * 60_000,
  maxIncorrectAttempts: 5,
  resendCooldownMs: 60_000,
  maxSendsPerRecipientPerHour: 3,
});

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function requireConfiguredSecrets(hmacSecret, encryptionKey) {
  if (typeof hmacSecret !== "string" || hmacSecret.length < 32) {
    throw fail(503, "RECIPIENT_AUTHORIZATION_NOT_CONFIGURED", "Recipient authorization is not configured.");
  }
  const key = Buffer.from(String(encryptionKey ?? ""), "base64");
  if (key.length !== 32) {
    throw fail(503, "RECIPIENT_AUTHORIZATION_DELIVERY_NOT_CONFIGURED", "Recipient authorization email delivery is not configured.");
  }
}

async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createRecipientAuthorizationService({
  prismaClient,
  hmacSecret,
  encryptionKey,
  clock = () => new Date(),
  codeGenerator = generateRecipientAuthorizationCode,
}) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  const repo = createRecipientAuthorizationRepository({ prismaClient });
  const email = createRecipientAuthorizationEmailService({ prismaClient, encryptionKey });

  async function requireHubOperator(tx, hubPointId, userId) {
    const [user, hub, membership] = await Promise.all([
      repo.findUser(userId, tx),
      tx.hubPoint.findUnique({
        where: { id: hubPointId },
        select: { id: true, name: true, status: true, supportsCollection: true },
      }),
      repo.findHubOperator(hubPointId, userId, tx),
    ]);
    if (!user || user.status !== "ACTIVE" || !user.emailVerifiedAt) {
      throw fail(403, "HUB_OPERATOR_REQUIRED", "An active, email-verified hub operator is required.");
    }
    if (!hub || hub.status !== "ACTIVE" || !hub.supportsCollection) {
      throw fail(409, "HUB_COLLECTION_NOT_ENABLED", "This hub is not enabled for recipient collection.");
    }
    if (!membership?.isActive) {
      throw fail(403, "HUB_OPERATOR_REQUIRED", "An active membership at the selected hub is required.");
    }
    return { user, hub, membership };
  }

  async function assertCollectionReady(tx, intake, hubPointId) {
    if (!intake || intake.hubPointId !== hubPointId) {
      throw fail(404, "HUB_INTAKE_NOT_FOUND", "The parcel intake was not found at this hub.");
    }
    const booking = intake.parcelBooking;
    const leg = intake.deliveryLeg;
    if (booking.recipientHandoffMode !== "HUB_COLLECTION"
      || booking.recipientHubPointId !== hubPointId
      || leg.destinationHubPointId !== hubPointId) {
      throw fail(409, "RECIPIENT_COLLECTION_ROUTE_MISMATCH", "This parcel is not routed for collection at the selected hub.");
    }
    if (!booking.recipientEmail) {
      throw fail(409, "RECIPIENT_EMAIL_REQUIRED", "A recipient email address is required before collection authorization can be issued.");
    }
    if (booking.paymentStatus !== "SUCCEEDED") {
      throw fail(409, "BOOKING_NOT_PAID", "Recipient collection authorization requires a successfully paid booking.");
    }
    if (["CANCELLED", "CANCELLATION_PENDING", "COMPLETED"].includes(booking.status)) {
      throw fail(409, "BOOKING_NOT_COLLECTIBLE", "This booking is not eligible for recipient collection.");
    }
    if (intake.status !== "RECEIVED" || leg.status !== "COMPLETED") {
      throw fail(409, "RECIPIENT_COLLECTION_NOT_READY", "The final hub intake must be confirmed before collection authorization.");
    }
    if (intake.driverAssignmentHubRecovery) {
      throw fail(409, "RECIPIENT_COLLECTION_RECOVERY_REVIEW_REQUIRED", "A recovered parcel requires its approved continuation workflow before recipient collection.");
    }
    if (intake.disposition && intake.disposition.status !== "ROUTE_APPROVED") {
      throw fail(409, "RECIPIENT_COLLECTION_DISPOSITION_REQUIRED", "The hub intake disposition must be resolved before recipient collection.");
    }
    const latestLeg = await repo.findLatestDeliveryLeg(booking.id, tx);
    if (!latestLeg || latestLeg.id !== leg.id) {
      throw fail(409, "RECIPIENT_COLLECTION_NOT_FINAL_LEG", "Recipient collection can only be authorized at the booking's final delivery hub.");
    }
    const attributions = intake.packageAttributions ?? [];
    const packageCount = await repo.countBookingPackages(booking.id, tx);
    if (!packageCount || attributions.length !== packageCount
      || attributions.some(item => item.decision !== "ACCEPTED")) {
      throw fail(409, "RECIPIENT_COLLECTION_PACKAGE_INTAKE_INCOMPLETE", "Every booking package must be accepted into hub custody before recipient collection.");
    }
    const openEvents = await repo.findOpenPackageEvents(attributions.map(item => item.id), tx);
    if (openEvents.length !== attributions.length
      || new Set(openEvents.map(item => item.intakeAttributionId)).size !== attributions.length) {
      throw fail(409, "RECIPIENT_COLLECTION_CUSTODY_EVIDENCE_INCOMPLETE", "Complete package-level custody evidence is required before recipient collection.");
    }
    const blockingCase = await repo.findBlockingOperationalCase(leg.id, tx);
    if (blockingCase) {
      throw fail(409, "HUB_OPERATIONAL_CASE_OPEN", "Resolve the open operational exception before authorizing recipient collection.");
    }
    return { booking, leg };
  }

  async function reserveSendWindow(tx, recipientContactHash, now) {
    await repo.lockRecipientContact(recipientContactHash, tx);
    const latest = await repo.findLatestDeliveryAttempt(recipientContactHash, tx);
    if (latest) {
      const cooldownEndsAt = new Date(latest.requestedAt.getTime() + RECIPIENT_AUTHORIZATION_POLICY.resendCooldownMs);
      if (cooldownEndsAt > now) {
        const retryAfterSeconds = Math.ceil((cooldownEndsAt.getTime() - now.getTime()) / 1000);
        throw fail(429, "RECIPIENT_AUTHORIZATION_RESEND_COOLDOWN", "Wait before requesting another collection code.", { retryAfterSeconds });
      }
    }
    const recentCount = await repo.countRecentDeliveryAttempts(
      recipientContactHash,
      new Date(now.getTime() - 60 * 60_000),
      tx,
    );
    if (recentCount >= RECIPIENT_AUTHORIZATION_POLICY.maxSendsPerRecipientPerHour) {
      throw fail(429, "RECIPIENT_AUTHORIZATION_SEND_RATE_LIMITED", "The recipient has reached the collection-code send limit for this hour.");
    }
  }

  async function enqueueCode(tx, {
    challengeId, deliveryAttemptId, deliveryVersion, recipientEmail, bookingReference, hubName, now,
  }) {
    const code = codeGenerator();
    const expiresAt = new Date(now.getTime() + RECIPIENT_AUTHORIZATION_POLICY.challengeLifetimeMs);
    const codeHash = hashRecipientAuthorizationCode({ challengeId, code, secret: hmacSecret });
    await email.enqueueInTransaction(tx, {
      challengeId, deliveryAttemptId, deliveryVersion, recipientEmail, code,
      bookingReference, hubName, expiresAt,
    });
    return { codeHash, expiresAt };
  }

  return Object.freeze({
    async issueRecipientAuthorization({ hubPointId, intakeRecordId, userId }) {
      requireConfiguredSecrets(hmacSecret, encryptionKey);
      return serializableTransaction(prismaClient, async tx => {
        const initial = await repo.findIntakeContext(intakeRecordId, tx);
        if (!initial) throw fail(404, "HUB_INTAKE_NOT_FOUND", "The parcel intake was not found.");
        await repo.lockBooking(initial.parcelBookingId, tx);
        await repo.lockDeliveryLeg(initial.deliveryLegId, tx);
        await repo.lockIntake(intakeRecordId, tx);
        await repo.lockHub(hubPointId, tx);
        const intake = await repo.findIntakeContext(intakeRecordId, tx);
        const { hub } = await requireHubOperator(tx, hubPointId, userId);
        const { booking, leg } = await assertCollectionReady(tx, intake, hubPointId);
        const recipientEmail = booking.recipientEmail.trim().toLowerCase();
        const recipientContactHash = hashRecipientAuthorizationContact({ email: recipientEmail, secret: hmacSecret });
        await repo.lockRecipientContact(recipientContactHash, tx);
        const active = await repo.findActiveChallenge(booking.id, leg.id, tx);
        if (active) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_ALREADY_ACTIVE", "A collection authorization challenge already exists. Use the resend action when its cooldown permits.");
        }
        const now = clock();
        await reserveSendWindow(tx, recipientContactHash, now);
        const latest = await repo.findLatestChallenge(booking.id, leg.id, tx);
        const challengeId = randomUUID();
        const deliveryAttemptId = randomUUID();
        const sequence = (latest?.sequence ?? 0) + 1;
        const deliveryVersion = 1;
        const { codeHash, expiresAt } = await enqueueCode(tx, {
          challengeId, deliveryAttemptId, deliveryVersion, recipientEmail,
          bookingReference: booking.publicReference, hubName: hub.name, now,
        });
        const challenge = await repo.createChallenge({
          id: challengeId,
          parcelBookingId: booking.id,
          deliveryLegId: leg.id,
          hubPointId,
          initiatedByUserId: userId,
          action: "RECIPIENT_HUB_COLLECTION",
          sequence,
          recipientContactHash,
          codeHash,
          status: "PENDING_DELIVERY",
          emailDeliveryStatus: "PENDING",
          expiresAt,
          maxAttempts: RECIPIENT_AUTHORIZATION_POLICY.maxIncorrectAttempts,
          failedAttempts: 0,
          resendCount: 0,
          deliveryVersion,
        }, tx);
        await repo.createDeliveryAttempt({
          id: deliveryAttemptId, challengeId, recipientContactHash,
          deliveryVersion, requestedAt: now, deliveryStatus: "PENDING",
        }, tx);
        await repo.createAudit({
          actorUserId: userId,
          entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE",
          entityId: challenge.id,
          action: "RECIPIENT_HUB_COLLECTION_CODE_QUEUED",
          before: null,
          after: { status: challenge.status, hubPointId, sequence, deliveryVersion, expiresAt: expiresAt.toISOString() },
          metadata: { intakeRecordId, deliveryAttemptId },
        }, tx);
        return { challengeId, status: "PENDING_DELIVERY", deliveryStatus: "PENDING", expiresAt, resendAfterSeconds: 60 };
      });
    },

    async resendRecipientAuthorization({ challengeId, userId }) {
      requireConfiguredSecrets(hmacSecret, encryptionKey);
      return serializableTransaction(prismaClient, async tx => {
        const initial = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!initial) throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        await repo.lockBooking(initial.parcelBookingId, tx);
        await repo.lockDeliveryLeg(initial.deliveryLegId, tx);
        await repo.lockHub(initial.hubPointId, tx);
        const intake = await tx.hubIntakeRecord.findFirst({
          where: {
            parcelBookingId: initial.parcelBookingId,
            deliveryLegId: initial.deliveryLegId,
            hubPointId: initial.hubPointId,
            status: "RECEIVED",
          },
          select: { id: true },
        });
        if (!intake) throw fail(409, "RECIPIENT_COLLECTION_INTAKE_NOT_FOUND", "The parcel is no longer held in a collectible hub intake.");
        await repo.lockIntake(intake.id, tx);
        const challenge = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!challenge) throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        const { hub } = await requireHubOperator(tx, challenge.hubPointId, userId);
        const currentIntake = await repo.findIntakeContext(intake.id, tx);
        const { booking, leg } = await assertCollectionReady(tx, currentIntake, challenge.hubPointId);
        const recipientEmail = booking.recipientEmail.trim().toLowerCase();
        const recipientContactHash = hashRecipientAuthorizationContact({ email: recipientEmail, secret: hmacSecret });
        if (recipientContactHash !== challenge.recipientContactHash) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED", "The recipient contact changed; a new authorization challenge is required.");
        }
        const now = clock();
        if (challenge.expiresAt <= now || challenge.status === "EXPIRED") {
          if (challenge.status !== "EXPIRED") await repo.updateChallenge(challenge.id, { status: "EXPIRED" }, tx);
          throw fail(409, "RECIPIENT_AUTHORIZATION_EXPIRED", "This collection code has expired. Request a new code.");
        }
        if (!["ACTIVE", "PENDING_DELIVERY"].includes(challenge.status)
          || challenge.failedAttempts >= challenge.maxAttempts) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_NOT_RESENDABLE", "This collection authorization challenge cannot be resent.");
        }
        await reserveSendWindow(tx, recipientContactHash, now);
        const deliveryVersion = challenge.deliveryVersion + 1;
        const deliveryAttemptId = randomUUID();
        const { codeHash, expiresAt } = await enqueueCode(tx, {
          challengeId, deliveryAttemptId, deliveryVersion, recipientEmail,
          bookingReference: booking.publicReference, hubName: hub.name, now,
        });
        await repo.supersedeOlderAttempts(challengeId, deliveryVersion, tx);
        const updated = await repo.updateChallenge(challengeId, {
          codeHash,
          status: "PENDING_DELIVERY",
          emailDeliveryStatus: "PENDING",
          emailProviderMessageId: null,
          emailErrorCode: null,
          expiresAt,
          deliveryVersion,
          resendCount: { increment: 1 },
        }, tx);
        await repo.createDeliveryAttempt({
          id: deliveryAttemptId, challengeId, recipientContactHash,
          deliveryVersion, requestedAt: now, deliveryStatus: "PENDING",
        }, tx);
        await repo.createAudit({
          actorUserId: userId,
          entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE",
          entityId: challengeId,
          action: "RECIPIENT_HUB_COLLECTION_CODE_RESEND_QUEUED",
          before: { status: challenge.status, deliveryVersion: challenge.deliveryVersion, expiresAt: challenge.expiresAt.toISOString() },
          after: { status: updated.status, deliveryVersion, expiresAt: expiresAt.toISOString() },
          metadata: { deliveryAttemptId },
        }, tx);
        return { challengeId, status: "PENDING_DELIVERY", deliveryStatus: "PENDING", expiresAt, resendAfterSeconds: 60 };
      });
    },
  });
}
