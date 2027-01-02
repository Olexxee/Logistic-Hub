import { randomUUID } from "node:crypto";
import {
  generateRecipientAuthorizationCode,
  hashRecipientAuthorizationCode,
  hashRecipientAuthorizationContact,
  hashRecipientAuthorizationRequestIp,
  verifyRecipientAuthorizationCode,
  verifyRecipientAuthorizationContactHash,
} from "./recipient-authorization.crypto.js";
import { createRecipientAuthorizationEmailService } from "./recipient-authorization-email.service.js";
import { createRecipientAuthorizationRepository } from "./recipient-authorization.repository.js";
import { assessCustodyClosingEvents } from "../partner-pricing/partner-earning-assessments.service.js";
import { projectIntegrationShipmentEvent } from "../integrations/integration-shipment-events.projector.js";

export const RECIPIENT_AUTHORIZATION_POLICY = Object.freeze({
  challengeLifetimeMs: 5 * 60_000,
  maxIncorrectAttempts: 5,
  resendCooldownMs: 60_000,
  maxSendsPerRecipientPerHour: 3,
  maxSendsPerBookingPerHour: 5,
  maxSendsPerHubPerHour: 60,
  maxSendsPerIpPerHour: 10,
});

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function requireHmacSecret(hmacSecret) {
  if (typeof hmacSecret !== "string" || hmacSecret.length < 32) {
    throw fail(503, "RECIPIENT_AUTHORIZATION_NOT_CONFIGURED", "Recipient authorization is not configured.");
  }
}

function requireConfiguredSecrets(hmacSecret, encryptionKey) {
  requireHmacSecret(hmacSecret);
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
  rateLimits = {},
  clock = () => new Date(),
  codeGenerator = generateRecipientAuthorizationCode,
  custodyAssessment = assessCustodyClosingEvents,
}) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  const repo = createRecipientAuthorizationRepository({ prismaClient });
  const email = createRecipientAuthorizationEmailService({ prismaClient, encryptionKey });
  const limits = { ...RECIPIENT_AUTHORIZATION_POLICY, ...rateLimits };

  async function requireHubOperator(tx, hubPointId, userId, { requireCollectionEnabled = true } = {}) {
    const [user, hub, publicService, membership] = await Promise.all([
      repo.findUser(userId, tx),
      tx.hubPoint.findUnique({
        where: { id: hubPointId },
        select: { id: true, name: true, status: true },
      }),
      requireCollectionEnabled
        ? tx.hubPublicService.findUnique({
          where: { hubPointId_serviceType: { hubPointId, serviceType: "PARCEL_DELIVERY" } },
          select: { supportsCollection: true },
        })
        : Promise.resolve(null),
      repo.findHubOperator(hubPointId, userId, tx),
    ]);
    if (!user || user.status !== "ACTIVE" || !user.emailVerifiedAt) {
      throw fail(403, "HUB_OPERATOR_REQUIRED", "An active, email-verified hub operator is required.");
    }
    if (!hub || (requireCollectionEnabled && (hub.status !== "ACTIVE" || !publicService?.supportsCollection))) {
      throw fail(409, "HUB_COLLECTION_NOT_ENABLED", "This hub is not enabled for recipient collection.");
    }
    if (!membership?.isActive) {
      throw fail(403, "HUB_OPERATOR_REQUIRED", "An active membership at the selected hub is required.");
    }
    return { user, hub, membership };
  }

  async function assertCollectionReady(tx, intake, hubPointId, expectedScope = {}) {
    if (!intake || intake.hubPointId !== hubPointId) {
      throw fail(404, "HUB_INTAKE_NOT_FOUND", "The parcel intake was not found at this hub.");
    }
    if ((expectedScope.intakeRecordId && intake.id !== expectedScope.intakeRecordId)
      || (expectedScope.parcelBookingId && intake.parcelBookingId !== expectedScope.parcelBookingId)
      || (expectedScope.deliveryLegId && intake.deliveryLegId !== expectedScope.deliveryLegId)) {
      throw fail(409, "RECIPIENT_COLLECTION_INTAKE_SCOPE_MISMATCH", "The authorization challenge is not bound to this exact hub intake and delivery leg.");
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
    if (booking.status !== "IN_TRANSIT") {
      throw fail(409, "BOOKING_NOT_READY_FOR_RECIPIENT_COLLECTION", "The booking must be in transit with its final hub leg completed before recipient collection.");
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

  async function reserveSendWindow(tx, { recipientContactHash, parcelBookingId, hubPointId, requestIpHash }, now) {
    await repo.lockRateLimitScopes([
      `recipient:${recipientContactHash}`,
      `booking:${parcelBookingId}`,
      `hub:${hubPointId}`,
      requestIpHash ? `ip:${requestIpHash}` : null,
    ], tx);
    const latest = await repo.findLatestDeliveryAttempt(recipientContactHash, tx);
    if (latest) {
      const cooldownEndsAt = new Date(latest.requestedAt.getTime() + RECIPIENT_AUTHORIZATION_POLICY.resendCooldownMs);
      if (cooldownEndsAt > now) {
        const retryAfterSeconds = Math.ceil((cooldownEndsAt.getTime() - now.getTime()) / 1000);
        throw fail(429, "RECIPIENT_AUTHORIZATION_RESEND_COOLDOWN", "Wait before requesting another collection code.", { retryAfterSeconds });
      }
    }
    const since = new Date(now.getTime() - 60 * 60_000);
    const checks = [
      ["RECIPIENT_AUTHORIZATION_SEND_RATE_LIMITED", await repo.countRecentDeliveryAttempts(recipientContactHash, since, tx), limits.maxSendsPerRecipientPerHour],
      ["RECIPIENT_AUTHORIZATION_BOOKING_RATE_LIMITED", await repo.countRecentBookingAttempts(parcelBookingId, since, tx), limits.maxSendsPerBookingPerHour],
      ["RECIPIENT_AUTHORIZATION_HUB_RATE_LIMITED", await repo.countRecentHubAttempts(hubPointId, since, tx), limits.maxSendsPerHubPerHour],
      ...(requestIpHash ? [["RECIPIENT_AUTHORIZATION_IP_RATE_LIMITED", await repo.countRecentIpAttempts(requestIpHash, since, tx), limits.maxSendsPerIpPerHour]] : []),
    ];
    for (const [code, count, limit] of checks) {
      if (count >= limit) throw fail(429, code, "The collection-code send limit for this scope has been reached.");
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
    async getRecipientAuthorizationStatus({ hubPointId, intakeRecordId, userId }) {
      requireHmacSecret(hmacSecret);
      return prismaClient.$transaction(async tx => {
        const intake = await repo.findIntakeContext(intakeRecordId, tx);
        if (!intake || intake.hubPointId !== hubPointId) {
          throw fail(404, "HUB_INTAKE_NOT_FOUND", "The parcel intake was not found at this hub.");
        }
        await requireHubOperator(tx, hubPointId, userId);
        const challenge = await repo.findLatestChallengeForIntake({
          hubPointId,
          intakeRecordId,
          parcelBookingId: intake.parcelBookingId,
          deliveryLegId: intake.deliveryLegId,
        }, tx);
        if (!challenge) return { challenge: null, resendAfterSeconds: 0 };
        const latestAttempt = await repo.findLatestChallengeDeliveryAttempt(challenge.id, tx);
        const cooldownEndsAt = latestAttempt
          ? new Date(latestAttempt.requestedAt.getTime() + limits.resendCooldownMs)
          : now;
        return {
          challenge: {
            id: challenge.id,
            status: challenge.status,
            deliveryStatus: challenge.emailDeliveryStatus,
            expiresAt: challenge.expiresAt,
            failedAttempts: challenge.failedAttempts,
            maxAttempts: challenge.maxAttempts,
            verifiedAt: challenge.verifiedAt,
            consumedAt: challenge.consumedAt,
            deliveryVersion: challenge.deliveryVersion,
          },
          resendAfterSeconds: Math.max(0, Math.ceil((cooldownEndsAt.getTime() - clock().getTime()) / 1000)),
        };
      });
    },

    async getRecipientAuthorizationStatus({ hubPointId, intakeRecordId, userId }) {
      requireHmacSecret(hmacSecret);
      return prismaClient.$transaction(async tx => {
        const intake = await repo.findIntakeContext(intakeRecordId, tx);
        if (!intake || intake.hubPointId !== hubPointId) {
          throw fail(404, "HUB_INTAKE_NOT_FOUND", "The parcel intake was not found at this hub.");
        }
        await requireHubOperator(tx, hubPointId, userId);
        const challenge = await repo.findLatestChallengeForIntake({
          hubPointId, intakeRecordId, parcelBookingId: intake.parcelBookingId, deliveryLegId: intake.deliveryLegId,
        }, tx);
        if (!challenge) return { challenge: null, resendAfterSeconds: 0 };
        const latestAttempt = await repo.findLatestChallengeDeliveryAttempt(challenge.id, tx);
        const cooldownEndsAt = latestAttempt
          ? new Date(latestAttempt.requestedAt.getTime() + limits.resendCooldownMs)
          : clock();
        return {
          challenge: {
            id: challenge.id, status: challenge.status, deliveryStatus: challenge.emailDeliveryStatus,
            expiresAt: challenge.expiresAt, failedAttempts: challenge.failedAttempts,
            maxAttempts: challenge.maxAttempts, verifiedAt: challenge.verifiedAt,
            consumedAt: challenge.consumedAt, deliveryVersion: challenge.deliveryVersion,
          },
          resendAfterSeconds: Math.max(0, Math.ceil((cooldownEndsAt.getTime() - clock().getTime()) / 1000)),
        };
      });
    },

    async issueRecipientAuthorization({ hubPointId, intakeRecordId, userId, requestIp }) {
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
        const { booking, leg } = await assertCollectionReady(tx, intake, hubPointId, { intakeRecordId, parcelBookingId: initial.parcelBookingId, deliveryLegId: initial.deliveryLegId });
        const recipientEmail = booking.recipientEmail.trim().toLowerCase();
        const recipientContactHash = hashRecipientAuthorizationContact({ email: recipientEmail, secret: hmacSecret });
        const requestIpHash = hashRecipientAuthorizationRequestIp({ ip: requestIp, secret: hmacSecret });
        const now = clock();
        const active = await repo.findActiveChallenge(booking.id, leg.id, tx);
        if (active && active.expiresAt <= now) {
          await repo.updateChallenge(active.id, { status: "EXPIRED" }, tx);
        } else if (active?.status === "VERIFIED") {
          throw fail(409, "RECIPIENT_AUTHORIZATION_ALREADY_VERIFIED", "Recipient authorization is already verified; complete the physical custody release workflow.");
        } else if (active) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_ALREADY_ACTIVE", "A collection authorization challenge already exists. Use the resend action when its cooldown permits.");
        }
        await reserveSendWindow(tx, { recipientContactHash, parcelBookingId: booking.id, hubPointId, requestIpHash }, now);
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
          intakeRecordId,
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
          deliveryVersion, requestedAt: now, deliveryStatus: "PENDING", requestIpHash,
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

    async resendRecipientAuthorization({ challengeId, userId, requestIp }) {
      requireConfiguredSecrets(hmacSecret, encryptionKey);
      return serializableTransaction(prismaClient, async tx => {
        const initial = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!initial || initial.action !== "RECIPIENT_HUB_COLLECTION") throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        await repo.lockBooking(initial.parcelBookingId, tx);
        await repo.lockDeliveryLeg(initial.deliveryLegId, tx);
        if (!initial.intakeRecordId) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_INTAKE_SCOPE_MISSING", "This authorization challenge is not bound to a specific hub intake; issue a new challenge.");
        }
        await repo.lockIntake(initial.intakeRecordId, tx);
        await repo.lockHub(initial.hubPointId, tx);
        await repo.lockChallenge(challengeId, initial.hubPointId, tx);
        const challenge = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!challenge) throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        const { hub } = await requireHubOperator(tx, challenge.hubPointId, userId);
        const currentIntake = await repo.findIntakeContext(challenge.intakeRecordId, tx);
        const { booking, leg } = await assertCollectionReady(tx, currentIntake, challenge.hubPointId, { intakeRecordId: challenge.intakeRecordId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId });
        const recipientEmail = booking.recipientEmail.trim().toLowerCase();
        const recipientContactHash = hashRecipientAuthorizationContact({ email: recipientEmail, secret: hmacSecret });
        const requestIpHash = hashRecipientAuthorizationRequestIp({ ip: requestIp, secret: hmacSecret });
        if (recipientContactHash !== challenge.recipientContactHash) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED", "The recipient contact changed; a new authorization challenge is required.");
        }
        const now = clock();
        if (challenge.expiresAt <= now || challenge.status === "EXPIRED") {
          throw fail(409, "RECIPIENT_AUTHORIZATION_EXPIRED", "This collection code has expired. Request a new code.");
        }
        if (!["ACTIVE", "PENDING_DELIVERY"].includes(challenge.status)
          || challenge.failedAttempts >= challenge.maxAttempts) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_NOT_RESENDABLE", "This collection authorization challenge cannot be resent.");
        }
        await reserveSendWindow(tx, { recipientContactHash, parcelBookingId: booking.id, hubPointId: challenge.hubPointId, requestIpHash }, now);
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
          deliveryVersion, requestedAt: now, deliveryStatus: "PENDING", requestIpHash,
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

    async verifyRecipientAuthorization({ challengeId, userId, code }) {
      requireHmacSecret(hmacSecret);
      if (!/^\d{6}$/.test(code ?? "")) {
        throw fail(400, "RECIPIENT_AUTHORIZATION_CODE_INVALID_FORMAT", "A six-digit collection code is required.");
      }
      return serializableTransaction(prismaClient, async tx => {
        const initial = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!initial || initial.action !== "RECIPIENT_HUB_COLLECTION") {
          throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        }
        await repo.lockBooking(initial.parcelBookingId, tx);
        await repo.lockDeliveryLeg(initial.deliveryLegId, tx);
        const intakeRef = initial.intakeRecordId ? { id: initial.intakeRecordId } : null;
        if (intakeRef) await repo.lockIntake(intakeRef.id, tx);
        await repo.lockHub(initial.hubPointId, tx);
        await repo.lockChallenge(challengeId, initial.hubPointId, tx);
        const challenge = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!challenge || challenge.action !== "RECIPIENT_HUB_COLLECTION") {
          throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        }
        await requireHubOperator(tx, challenge.hubPointId, userId);
        const now = clock();
        const audit = (action, before, after) => repo.createAudit({
          actorUserId: userId,
          entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE",
          entityId: challengeId,
          action,
          before,
          after,
          metadata: { hubPointId: challenge.hubPointId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId, intakeRecordId: challenge.intakeRecordId },
        }, tx);
        const safeChallenge = value => ({
          id: value.id,
          status: value.status,
          emailDeliveryStatus: value.emailDeliveryStatus,
          expiresAt: value.expiresAt,
          failedAttempts: value.failedAttempts,
          maxAttempts: value.maxAttempts,
          verifiedAt: value.verifiedAt,
        });

        if (challenge.status === "LOCKED") return { blocker: "RECIPIENT_AUTHORIZATION_LOCKED" };
        if (challenge.status === "EXPIRED" || challenge.expiresAt <= now) {
          if (["PENDING_DELIVERY", "ACTIVE", "VERIFIED"].includes(challenge.status)) {
            await repo.updateChallenge(challengeId, { status: "EXPIRED" }, tx);
            await audit("RECIPIENT_AUTHORIZATION_EXPIRED", { status: challenge.status }, { status: "EXPIRED" });
          }
          return { blocker: "RECIPIENT_AUTHORIZATION_EXPIRED" };
        }
        if (challenge.status === "DELIVERY_FAILED" || challenge.emailDeliveryStatus === "FAILED") {
          return { blocker: "RECIPIENT_AUTHORIZATION_EMAIL_FAILED" };
        }
        if (!["ACTIVE", "VERIFIED"].includes(challenge.status)
          || challenge.emailDeliveryStatus !== "ACCEPTED") {
          return { blocker: "RECIPIENT_AUTHORIZATION_NOT_ACTIVE" };
        }

        const intake = intakeRef ? await repo.findIntakeContext(intakeRef.id, tx) : null;
        let booking;
        try {
          ({ booking } = await assertCollectionReady(tx, intake, challenge.hubPointId, { intakeRecordId: challenge.intakeRecordId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId }));
        } catch (error) {
          if (error.code === "HUB_OPERATIONAL_CASE_OPEN") {
            return { blocker: error.code };
          }
          const revokedReasons = new Set([
            "HUB_INTAKE_NOT_FOUND",
            "RECIPIENT_COLLECTION_INTAKE_SCOPE_MISMATCH",
            "RECIPIENT_COLLECTION_ROUTE_MISMATCH",
            "RECIPIENT_EMAIL_REQUIRED",
            "BOOKING_NOT_PAID",
            "BOOKING_NOT_COLLECTIBLE",
            "RECIPIENT_COLLECTION_NOT_READY",
            "RECIPIENT_COLLECTION_RECOVERY_REVIEW_REQUIRED",
            "RECIPIENT_COLLECTION_DISPOSITION_REQUIRED",
            "RECIPIENT_COLLECTION_NOT_FINAL_LEG",
            "RECIPIENT_COLLECTION_PACKAGE_INTAKE_INCOMPLETE",
            "RECIPIENT_COLLECTION_CUSTODY_EVIDENCE_INCOMPLETE",
          ]);
          if (!revokedReasons.has(error.code)) throw error;
          await repo.updateChallenge(challengeId, { status: "REVOKED", revokedAt: now }, tx);
          await audit("RECIPIENT_AUTHORIZATION_REVOKED_CUSTODY_CHANGED", { status: challenge.status }, { status: "REVOKED", reasonCode: error.code });
          return { blocker: "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD" };
        }

        if (!verifyRecipientAuthorizationContactHash({
          email: booking.recipientEmail,
          expectedHash: challenge.recipientContactHash,
          secret: hmacSecret,
        })) {
          await repo.updateChallenge(challengeId, { status: "REVOKED", revokedAt: now }, tx);
          await audit("RECIPIENT_AUTHORIZATION_REVOKED_CONTACT_CHANGED", { status: challenge.status }, { status: "REVOKED" });
          return { blocker: "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED" };
        }

        if (challenge.status !== "VERIFIED" && challenge.failedAttempts >= challenge.maxAttempts) {
          await repo.updateChallenge(challengeId, { status: "LOCKED" }, tx);
          await audit("RECIPIENT_AUTHORIZATION_LOCKED", { failedAttempts: challenge.failedAttempts }, { status: "LOCKED" });
          return { blocker: "RECIPIENT_AUTHORIZATION_LOCKED" };
        }

        const valid = verifyRecipientAuthorizationCode({
          challengeId,
          code,
          expectedHash: challenge.codeHash,
          secret: hmacSecret,
        });
        if (challenge.status === "VERIFIED" && valid) {
          return {
            challenge: safeChallenge(challenge),
            recipientAuthorizationVerified: true,
            custodyReleased: false,
            replay: true,
          };
        }
        if (challenge.status === "VERIFIED" && !valid) {
          return { blocker: "RECIPIENT_AUTHORIZATION_CODE_INVALID" };
        }
        if (!valid) {
          const failedAttempts = challenge.failedAttempts + 1;
          const locked = failedAttempts >= challenge.maxAttempts;
          const updated = await tx.recipientAuthorizationChallenge.updateMany({
            where: {
              id: challengeId,
              hubPointId: challenge.hubPointId,
              status: "ACTIVE",
              failedAttempts: challenge.failedAttempts,
              expiresAt: { gt: now },
            },
            data: { failedAttempts, ...(locked ? { status: "LOCKED" } : {}) },
          });
          if (updated.count !== 1) return { blocker: "RECIPIENT_AUTHORIZATION_STATE_CONFLICT" };
          await audit(
            locked ? "RECIPIENT_AUTHORIZATION_LOCKED" : "RECIPIENT_AUTHORIZATION_FAILED",
            { failedAttempts: challenge.failedAttempts },
            { failedAttempts, status: locked ? "LOCKED" : "ACTIVE" },
          );
          return {
            blocker: locked ? "RECIPIENT_AUTHORIZATION_LOCKED" : "RECIPIENT_AUTHORIZATION_CODE_INVALID",
            remainingAttempts: Math.max(0, challenge.maxAttempts - failedAttempts),
          };
        }

        const updated = await tx.recipientAuthorizationChallenge.updateMany({
          where: {
            id: challengeId,
            hubPointId: challenge.hubPointId,
            status: "ACTIVE",
            emailDeliveryStatus: "ACCEPTED",
            failedAttempts: challenge.failedAttempts,
            expiresAt: { gt: now },
          },
          data: { status: "VERIFIED", verifiedAt: now },
        });
        if (updated.count !== 1) return { blocker: "RECIPIENT_AUTHORIZATION_STATE_CONFLICT" };
        await audit("RECIPIENT_AUTHORIZATION_VERIFIED", { status: "ACTIVE" }, { status: "VERIFIED", verifiedAt: now.toISOString() });
        return {
          challenge: safeChallenge({ ...challenge, status: "VERIFIED", verifiedAt: now }),
          recipientAuthorizationVerified: true,
          custodyReleased: false,
          replay: false,
        };
      });
    },

    async releaseRecipientCollection({ challengeId, userId, recipientPresent, conditionAtRelease, conditionAtReceipt, evidence }) {
      requireHmacSecret(hmacSecret);
      if (recipientPresent !== true) {
        throw fail(400, "RECIPIENT_PRESENCE_CONFIRMATION_REQUIRED", "The hub operator must confirm the recipient is physically present before release.");
      }
      return serializableTransaction(prismaClient, async tx => {
        const initial = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!initial || initial.action !== "RECIPIENT_HUB_COLLECTION") {
          throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        }
        await repo.lockBooking(initial.parcelBookingId, tx);
        await repo.lockDeliveryLeg(initial.deliveryLegId, tx);
        const intakeRef = initial.intakeRecordId ? { id: initial.intakeRecordId } : null;
        if (intakeRef) await repo.lockIntake(intakeRef.id, tx);
        await repo.lockHub(initial.hubPointId, tx);
        await repo.lockChallenge(challengeId, initial.hubPointId, tx);
        const challenge = await tx.recipientAuthorizationChallenge.findUnique({ where: { id: challengeId } });
        if (!challenge || challenge.action !== "RECIPIENT_HUB_COLLECTION") {
          throw fail(404, "RECIPIENT_AUTHORIZATION_NOT_FOUND", "The collection authorization challenge was not found.");
        }
        await requireHubOperator(tx, challenge.hubPointId, userId, { requireCollectionEnabled: challenge.status !== "CONSUMED" });
        const safeHandover = handover => ({
          id: handover.id,
          status: handover.status,
          confirmedAt: handover.confirmedAt,
          conditionAtRelease: handover.conditionAtRelease,
          conditionAtReceipt: handover.conditionAtReceipt,
        });
        if (challenge.status === "CONSUMED" && !challenge.custodyHandoverId) {
          throw fail(500, "RECIPIENT_AUTHORIZATION_RELEASE_INTEGRITY_ERROR", "The consumed recipient authorization has no linked custody handover.");
        }
        if (challenge.status === "CONSUMED" && challenge.custodyHandoverId) {
          const existing = await tx.custodyHandover.findUnique({ where: { id: challenge.custodyHandoverId } });
          if (!existing || existing.parcelBookingId !== challenge.parcelBookingId
            || existing.deliveryLegId !== challenge.deliveryLegId
            || existing.hubPointId !== challenge.hubPointId
            || existing.fromPartyType !== "HUB" || existing.toPartyType !== "RECIPIENT"
            || existing.status !== "CONFIRMED") {
            throw fail(500, "RECIPIENT_AUTHORIZATION_RELEASE_INTEGRITY_ERROR", "The recorded recipient release handover could not be reconciled.");
          }
          return {
            handover: safeHandover(existing),
            bookingStatus: "COMPLETED",
            custodyReleased: true,
            replay: true,
          };
        }
        const now = clock();
        if (challenge.status === "EXPIRED" || (challenge.status === "VERIFIED" && challenge.expiresAt <= now)) {
          if (challenge.status === "VERIFIED") {
            await repo.updateChallenge(challengeId, { status: "EXPIRED" }, tx);
            await repo.createAudit({
              actorUserId: userId, entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE", entityId: challengeId,
              action: "RECIPIENT_AUTHORIZATION_EXPIRED_BEFORE_RELEASE",
              before: { status: challenge.status }, after: { status: "EXPIRED" },
              metadata: { hubPointId: challenge.hubPointId, parcelBookingId: challenge.parcelBookingId },
            }, tx);
          }
          return { blocker: "RECIPIENT_AUTHORIZATION_EXPIRED" };
        }
        if (challenge.status !== "VERIFIED" || !challenge.verifiedAt
          || challenge.emailDeliveryStatus !== "ACCEPTED") {
          return { blocker: "RECIPIENT_AUTHORIZATION_NOT_VERIFIED" };
        }
        const intake = intakeRef ? await repo.findIntakeContext(intakeRef.id, tx) : null;
        let booking, leg;
        try {
          ({ booking, leg } = await assertCollectionReady(tx, intake, challenge.hubPointId, { intakeRecordId: challenge.intakeRecordId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId }));
        } catch (error) {
          if (error.code === "HUB_OPERATIONAL_CASE_OPEN") return { blocker: error.code };
          const revokedReasons = new Set([
            "HUB_INTAKE_NOT_FOUND",
            "RECIPIENT_COLLECTION_INTAKE_SCOPE_MISMATCH",
            "RECIPIENT_COLLECTION_ROUTE_MISMATCH",
            "RECIPIENT_EMAIL_REQUIRED",
            "BOOKING_NOT_PAID",
            "BOOKING_NOT_READY_FOR_RECIPIENT_COLLECTION",
            "BOOKING_NOT_COLLECTIBLE",
            "RECIPIENT_COLLECTION_NOT_READY",
            "RECIPIENT_COLLECTION_RECOVERY_REVIEW_REQUIRED",
            "RECIPIENT_COLLECTION_DISPOSITION_REQUIRED",
            "RECIPIENT_COLLECTION_NOT_FINAL_LEG",
            "RECIPIENT_COLLECTION_PACKAGE_INTAKE_INCOMPLETE",
            "RECIPIENT_COLLECTION_CUSTODY_EVIDENCE_INCOMPLETE",
          ]);
          if (!revokedReasons.has(error.code)) throw error;
          await repo.updateChallenge(challengeId, { status: "REVOKED", revokedAt: now }, tx);
          await repo.createAudit({
            actorUserId: userId, entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE", entityId: challengeId,
            action: "RECIPIENT_AUTHORIZATION_REVOKED_BEFORE_RELEASE",
            before: { status: challenge.status }, after: { status: "REVOKED", reasonCode: error.code },
            metadata: { hubPointId: challenge.hubPointId, parcelBookingId: challenge.parcelBookingId },
          }, tx);
          return { blocker: "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD" };
        }
        if (!verifyRecipientAuthorizationContactHash({
          email: booking.recipientEmail,
          expectedHash: challenge.recipientContactHash,
          secret: hmacSecret,
        })) {
          await repo.updateChallenge(challengeId, { status: "REVOKED", revokedAt: now }, tx);
          await repo.createAudit({
            actorUserId: userId, entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE", entityId: challengeId,
            action: "RECIPIENT_AUTHORIZATION_REVOKED_CONTACT_CHANGED",
            before: { status: challenge.status }, after: { status: "REVOKED" },
            metadata: { hubPointId: challenge.hubPointId, parcelBookingId: challenge.parcelBookingId },
          }, tx);
          return { blocker: "RECIPIENT_AUTHORIZATION_CONTACT_CHANGED" };
        }
        if (booking.recipientIsSender && !booking.senderId) {
          return { blocker: "RECIPIENT_SELF_IDENTITY_UNAVAILABLE" };
        }
        const attributions = intake.packageAttributions ?? [];
        const openingEvents = await repo.findOpenPackageEvents(attributions.map(item => item.id), tx);
        if (openingEvents.length !== attributions.length
          || new Set(openingEvents.map(item => item.intakeAttributionId)).size !== attributions.length) {
          return { blocker: "RECIPIENT_COLLECTION_CUSTODY_EVIDENCE_INCOMPLETE" };
        }
        const openingByAttribution = new Map(openingEvents.map(item => [item.intakeAttributionId, item]));
        const recipientPartyId = booking.recipientIsSender
          ? booking.senderId
          : `ACCOUNTLESS_RECIPIENT:${challenge.recipientContactHash}`;
        const handoverId = randomUUID();
        const handover = await tx.custodyHandover.create({
          data: {
            id: handoverId,
            parcelBookingId: booking.id,
            deliveryLegId: leg.id,
            hubPointId: challenge.hubPointId,
            fromPartyType: "HUB",
            fromPartyId: challenge.hubPointId,
            toPartyType: "RECIPIENT",
            toPartyId: recipientPartyId,
            initiatedByUserId: userId,
            confirmedByUserId: userId,
            status: "CONFIRMED",
            conditionAtRelease,
            conditionAtReceipt,
            evidence: {
              recipientAuthorization: {
                challengeId,
                verifiedAt: challenge.verifiedAt.toISOString(),
                deliveryVersion: challenge.deliveryVersion,
                recipientIsSender: booking.recipientIsSender,
              },
              operatorEvidence: evidence ?? [],
            },
            initiatedAt: now,
            confirmedAt: now,
          },
        });
        const closingEvents = attributions.map(item => {
          const opening = openingByAttribution.get(item.id);
          return {
            eventType: "CLOSED",
            intakeAttributionId: item.id,
            openingEventId: opening.id,
            handoverId,
            parcelBookingId: booking.id,
            deliveryLegId: leg.id,
            hubPointId: challenge.hubPointId,
            partnerId: item.partnerId ?? null,
            packageId: item.packageId,
            actorUserId: userId,
            eventAt: now,
            fromPartyType: "HUB",
            fromPartyId: challenge.hubPointId,
            toPartyType: "RECIPIENT",
            toPartyId: recipientPartyId,
          };
        });
        await tx.hubCustodyPackageEvent.createMany({ data: closingEvents });
        await custodyAssessment({
          tx,
          openingEventIds: openingEvents.map(item => item.id),
          assessedAt: now,
        });
        if (intake.disposition) {
          await tx.hubIntakeDisposition.update({
            where: { id: intake.disposition.id },
            data: { status: "RELEASED", releasedAt: now, releasedByUserId: userId },
          });
        }
        await tx.hubIntakeRecord.update({
          where: { id: intake.id },
          data: { status: "RELEASED", releasedAt: now },
        });
        await tx.parcelBooking.update({
          where: { id: booking.id },
          data: { status: "COMPLETED" },
        });
        const bookingEvent = await tx.bookingEvent.create({
          data: {
            parcelBookingId: booking.id,
            actorUserId: userId,
            eventType: "RECIPIENT_HUB_COLLECTION_CONFIRMED",
            fromStatus: booking.status,
            toStatus: "COMPLETED",
            metadata: {
              handoverId,
              deliveryLegId: leg.id,
              hubPointId: challenge.hubPointId,
              recipientAuthorizationChallengeId: challengeId,
              intakeRecordId: intake.id,
              recipientIsSender: booking.recipientIsSender,
              packageIds: attributions.map(item => item.packageId),
            },
          },
        });
        if (booking.integrationClientId) {
          await projectIntegrationShipmentEvent({
            tx,
            parcelBookingId: booking.id,
            sourceEvent: bookingEvent,
          });
        }
        const consumed = await tx.recipientAuthorizationChallenge.updateMany({
          where: {
            id: challengeId,
            hubPointId: challenge.hubPointId,
            status: "VERIFIED",
            consumedAt: null,
            custodyHandoverId: null,
          },
          data: {
            status: "CONSUMED",
            consumedAt: now,
            custodyHandoverId: handoverId,
          },
        });
        if (consumed.count !== 1) {
          throw fail(409, "RECIPIENT_AUTHORIZATION_RELEASE_CONFLICT", "The recipient authorization was consumed by another release operation.");
        }
        await repo.createAudit({
          actorUserId: userId,
          entityType: "CUSTODY_HANDOVER",
          entityId: handoverId,
          action: "RECIPIENT_HUB_COLLECTION_HANDOVER_CONFIRMED",
          before: null,
          after: {
            status: "CONFIRMED",
            fromPartyType: "HUB",
            fromPartyId: challenge.hubPointId,
            toPartyType: "RECIPIENT",
            recipientIsSender: booking.recipientIsSender,
            packageIds: attributions.map(item => item.packageId),
            confirmedAt: now.toISOString(),
          },
          metadata: { challengeId, intakeRecordId: intake.id },
        }, tx);
        await repo.createAudit({
          actorUserId: userId,
          entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE",
          entityId: challengeId,
          action: "RECIPIENT_AUTHORIZATION_CONSUMED",
          before: { status: "VERIFIED", consumedAt: null },
          after: { status: "CONSUMED", consumedAt: now.toISOString(), custodyHandoverId: handoverId },
          metadata: { hubPointId: challenge.hubPointId, parcelBookingId: booking.id, deliveryLegId: leg.id, intakeRecordId: intake.id },
        }, tx);
        await repo.createAudit({
          actorUserId: userId,
          entityType: "HUB_INTAKE_RECORD",
          entityId: intake.id,
          action: "HUB_CUSTODY_PACKAGE_INTERVALS_CLOSED",
          after: { handoverId, eventAt: now.toISOString(), packageIds: attributions.map(item => item.packageId) },
        }, tx);
        return {
          handover: safeHandover(handover),
          bookingStatus: "COMPLETED",
          custodyReleased: true,
          replay: false,
        };
      });
    },
  });
}
