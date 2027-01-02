import { randomUUID } from "node:crypto";
import {
  generateRecipientAuthorizationCode,
  hashRecipientAuthorizationCode,
  hashRecipientAuthorizationContact,
  hashRecipientAuthorizationRequestIp,
  verifyRecipientAuthorizationCode,
} from "./recipient-authorization.crypto.js";

const ACTION = "RECIPIENT_HUB_COLLECTION";
const ACTIVE_CHALLENGE_STATES = ["PENDING_DELIVERY", "ACTIVE", "VERIFIED"];
const HOUR_MS = 60 * 60 * 1000;

function fail(statusCode, code, message, details) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  if (details) error.details = details;
  return error;
}

function safeChallenge(challenge) {
  return {
    id: challenge.id,
    status: challenge.status,
    emailDeliveryStatus: challenge.emailDeliveryStatus,
    expiresAt: challenge.expiresAt,
    failedAttempts: challenge.failedAttempts,
    maxAttempts: challenge.maxAttempts,
    lastSentAt: challenge.lastSentAt,
    verifiedAt: challenge.verifiedAt,
    createdAt: challenge.createdAt,
  };
}

async function serializable(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

function assertPolicy(policy) {
  const required = [
    "ttlSeconds", "maxAttempts", "resendCooldownSeconds",
    "maxSendsPerRecipientPerHour", "maxSendsPerBookingPerHour",
    "maxSendsPerHubPerHour", "maxSendsPerIpPerHour",
  ];
  for (const key of required) {
    if (!Number.isInteger(policy?.[key]) || policy[key] < 1) {
      throw new TypeError(`A positive integer recipient authorization policy value is required: ${key}.`);
    }
  }
}

export function createRecipientAuthorizationService({
  prismaClient,
  emailService,
  hmacSecret,
  policy = {
    ttlSeconds: 300,
    maxAttempts: 5,
    resendCooldownSeconds: 60,
    maxSendsPerRecipientPerHour: 3,
    maxSendsPerBookingPerHour: 5,
    maxSendsPerHubPerHour: 60,
    maxSendsPerIpPerHour: 10,
  },
  clock = () => new Date(),
  codeGenerator = generateRecipientAuthorizationCode,
} = {}) {
  if (!prismaClient || !emailService) throw new Error("Prisma and recipient authorization email services are required.");
  assertPolicy(policy);

  function requireSecret() {
    if (typeof hmacSecret !== "string" || hmacSecret.trim().length < 32) {
      throw fail(503, "RECIPIENT_AUTHORIZATION_NOT_CONFIGURED", "Recipient collection authorization is not configured.");
    }
  }

  async function lockScopes(tx, values) {
    const keys = [...new Set(values.filter(Boolean))].sort();
    for (const key of keys) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    }
  }

  async function requireHubOperator(tx, hubPointId, userId, { requireCollectionCapability = true } = {}) {
    const [hub, membership] = await Promise.all([
      tx.hubPoint.findUnique({
        where: { id: hubPointId },
        select: {
          id: true, name: true, status: true, partnerId: true,
          partner: { select: { status: true, verificationStatus: true } },
          publicServices: {
            where: { serviceType: "PARCEL_DELIVERY" },
            select: { isDiscoverable: true, supportsCollection: true, unavailableFrom: true, unavailableUntil: true },
          },
          serviceZone: {
            select: {
              isActive: true,
              availability: {
                where: {
                  serviceType: "PARCEL_DELIVERY", isEnabled: true,
                  AND: [
                    { OR: [{ startsAt: null }, { startsAt: { lte: clock() } }] },
                    { OR: [{ endsAt: null }, { endsAt: { gte: clock() } }] },
                  ],
                },
                select: { id: true },
              },
              state: { select: { isActive: true, country: { select: { isActive: true } } } },
            },
          },
        },
      }),
      tx.hubPointOperator.findUnique({
        where: { hubPointId_userId: { hubPointId, userId } },
        select: { id: true, isActive: true, role: true, user: { select: { status: true, emailVerifiedAt: true } } },
      }),
    ]);
    if (!hub || hub.status !== "ACTIVE") throw fail(404, "COLLECTION_HUB_NOT_AVAILABLE", "The selected collection hub is not available.");
    if (requireCollectionCapability) {
      const collectionService = hub.publicServices.find(item => item.supportsCollection && item.isDiscoverable);
      const now = clock();
      const temporarilyUnavailable = collectionService && !(
        !collectionService.unavailableFrom
        || collectionService.unavailableFrom > now
        || (collectionService.unavailableUntil && collectionService.unavailableUntil <= now)
      );
      const partnerEligible = !hub.partnerId || (hub.partner?.status === "ACTIVE" && hub.partner?.verificationStatus === "VERIFIED");
      if (!collectionService || temporarilyUnavailable || !partnerEligible
        || !hub.serviceZone?.isActive || !hub.serviceZone?.state?.isActive
        || !hub.serviceZone?.state?.country?.isActive || !hub.serviceZone?.availability?.length) {
        throw fail(409, "HUB_COLLECTION_NOT_ENABLED", "This hub or its Parcel Delivery service zone is not currently available for collection.");
      }
    }
    if (!membership?.isActive || !["MANAGER", "OPERATOR"].includes(membership.role)
      || membership.user?.status !== "ACTIVE" || !membership.user?.emailVerifiedAt) {
      throw fail(403, "HUB_OPERATOR_REQUIRED", "An active, verified operator membership at this hub is required.");
    }
    return hub;
  }

  async function countSince(tx, where, since) {
    return tx.recipientAuthorizationChallenge.count({
      where: { ...where, createdAt: { gte: since } },
    });
  }

  async function audit(tx, { actorUserId, challengeId, action, hubPointId, parcelBookingId, deliveryLegId }) {
    await tx.operationalAuditEvent.create({
      data: {
        actorUserId,
        entityType: "RECIPIENT_AUTHORIZATION_CHALLENGE",
        entityId: challengeId,
        action,
        reason: "Hub operator recipient collection authorization workflow.",
        metadata: { hubPointId, parcelBookingId, deliveryLegId, action: ACTION },
      },
    });
  }

  return Object.freeze({
    async issue({ hubPointId, parcelBookingId, actorUserId, requestIp }) {
      requireSecret();
      const now = clock();
      const windowStart = new Date(now.getTime() - HOUR_MS);

      return serializable(prismaClient, async tx => {
        const hub = await requireHubOperator(tx, hubPointId, actorUserId);
        const booking = await tx.parcelBooking.findUnique({
          where: { id: parcelBookingId },
          select: {
            id: true, publicReference: true, status: true, paymentStatus: true,
            recipientHandoffMode: true, recipientHubPointId: true, recipientEmail: true,
          },
        });
        if (!booking) return { notFound: true };
        if (booking.recipientHandoffMode !== "HUB_COLLECTION" || booking.recipientHubPointId !== hubPointId) {
          throw fail(409, "RECIPIENT_COLLECTION_HUB_MISMATCH", "This booking is not assigned to this recipient collection hub.");
        }
        if (!booking.recipientEmail) {
          throw fail(409, "RECIPIENT_EMAIL_REQUIRED", "A recipient email snapshot is required before collection authorization.");
        }
        if (booking.paymentStatus !== "SUCCEEDED" || ["DRAFT", "CANCELLED", "FAILED", "COMPLETED"].includes(booking.status)) {
          throw fail(409, "PARCEL_NOT_READY_FOR_RECIPIENT_COLLECTION", "The parcel booking is not in a payable, active collection state.");
        }

        const legs = await tx.deliveryLeg.findMany({
          where: { parcelBookingId },
          orderBy: [{ sequence: "asc" }, { id: "asc" }],
          select: { id: true, sequence: true, status: true, destinationHubPointId: true },
        });
        const finalLeg = legs.at(-1);
        if (!finalLeg || finalLeg.destinationHubPointId !== hubPointId || ["CANCELLED", "FAILED"].includes(finalLeg.status)) {
          throw fail(409, "RECIPIENT_COLLECTION_LEG_NOT_READY", "The final delivery leg does not terminate at the selected collection hub.");
        }
        const intake = await tx.hubIntakeRecord.findFirst({
          where: { parcelBookingId, deliveryLegId: finalLeg.id, hubPointId },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        });
        if (intake?.status !== "RECEIVED") {
          throw fail(409, "PARCEL_NOT_RECEIVED_AT_COLLECTION_HUB", "The parcel must be physically received and recorded at this hub before authorization can be issued.");
        }

        const recipientContactHash = hashRecipientAuthorizationContact({ email: booking.recipientEmail, secret: hmacSecret });
        const requestIpHash = hashRecipientAuthorizationRequestIp({ ip: requestIp, secret: hmacSecret });
        await lockScopes(tx, [
          `recipient-contact:${recipientContactHash}`,
          `recipient-booking:${parcelBookingId}`,
          `recipient-hub:${hubPointId}`,
          requestIpHash ? `recipient-ip:${requestIpHash}` : null,
        ]);

        const latest = await tx.recipientAuthorizationChallenge.findFirst({
          where: { parcelBookingId, deliveryLegId: finalLeg.id, hubPointId, action: ACTION },
          orderBy: [{ sequence: "desc" }],
        });
        if (latest?.status === "VERIFIED" && latest.expiresAt > now) {
          return { blocker: "RECIPIENT_ALREADY_VERIFIED", challenge: safeChallenge(latest) };
        }
        if (latest?.status === "VERIFIED" && latest.expiresAt <= now) {
          await tx.recipientAuthorizationChallenge.updateMany({
            where: { id: latest.id, status: "VERIFIED" },
            data: { status: "EXPIRED" },
          });
        }
        if (latest && ACTIVE_CHALLENGE_STATES.includes(latest.status) && latest.lastSentAt) {
          const elapsed = now.getTime() - latest.lastSentAt.getTime();
          if (elapsed < policy.resendCooldownSeconds * 1000) {
            return {
              blocker: "RECIPIENT_AUTH_RESEND_COOLDOWN",
              retryAfterSeconds: Math.ceil((policy.resendCooldownSeconds * 1000 - elapsed) / 1000),
            };
          }
        }

        const limits = [
          ["RECIPIENT_AUTH_RECIPIENT_RATE_LIMIT", { recipientContactHash }, policy.maxSendsPerRecipientPerHour],
          ["RECIPIENT_AUTH_BOOKING_RATE_LIMIT", { parcelBookingId }, policy.maxSendsPerBookingPerHour],
          ["RECIPIENT_AUTH_HUB_RATE_LIMIT", { hubPointId }, policy.maxSendsPerHubPerHour],
          ...(requestIpHash ? [["RECIPIENT_AUTH_IP_RATE_LIMIT", { requestIpHash }, policy.maxSendsPerIpPerHour]] : []),
        ];
        for (const [code, where, limit] of limits) {
          if (await countSince(tx, where, windowStart) >= limit) {
            const oldest = await tx.recipientAuthorizationChallenge.findFirst({
              where: { ...where, createdAt: { gte: windowStart } },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: { createdAt: true },
            });
            const retryAfterSeconds = oldest
              ? Math.max(1, Math.ceil((oldest.createdAt.getTime() + HOUR_MS - now.getTime()) / 1000))
              : 60;
            return { blocker: code, retryAfterSeconds };
          }
        }

        await tx.recipientAuthorizationChallenge.updateMany({
          where: {
            parcelBookingId, deliveryLegId: finalLeg.id, hubPointId,
            status: { in: ACTIVE_CHALLENGE_STATES },
          },
          data: { status: "REVOKED", revokedAt: now },
        });

        const previousSequence = await tx.recipientAuthorizationChallenge.findFirst({
          where: { parcelBookingId, deliveryLegId: finalLeg.id, action: ACTION },
          orderBy: [{ sequence: "desc" }],
          select: { sequence: true },
        });
        const sequence = (previousSequence?.sequence ?? 0) + 1;
        const challengeId = `rca_${cryptoRandomId()}`;
        const code = codeGenerator();
        const expiresAt = new Date(now.getTime() + policy.ttlSeconds * 1000);
        const challenge = await tx.recipientAuthorizationChallenge.create({
          data: {
            id: challengeId, parcelBookingId, deliveryLegId: finalLeg.id, hubPointId,
            initiatedByUserId: actorUserId, action: ACTION, sequence,
            recipientContactHash, requestIpHash,
            codeHash: hashRecipientAuthorizationCode({ challengeId, code, secret: hmacSecret }),
            status: "PENDING_DELIVERY", emailDeliveryStatus: "PENDING",
            expiresAt, maxAttempts: policy.maxAttempts, failedAttempts: 0, resendCount: 0,
            lastSentAt: now,
          },
        });
        await emailService.enqueueInTransaction(tx, {
          challengeId, recipientEmail: booking.recipientEmail, code,
          bookingReference: booking.publicReference, hubName: hub.name, expiresAt,
        });
        await audit(tx, {
          actorUserId, challengeId, action: "RECIPIENT_AUTHORIZATION_ISSUED",
          hubPointId, parcelBookingId, deliveryLegId: finalLeg.id,
        });
        return { challenge: safeChallenge(challenge), replay: false };
      });
    },

    async verify({ hubPointId, challengeId, actorUserId, code }) {
      requireSecret();
      const now = clock();
      return serializable(prismaClient, async tx => {
        await requireHubOperator(tx, hubPointId, actorUserId, { requireCollectionCapability: false });
        await tx.$queryRaw`SELECT "id" FROM "recipient_authorization_challenges" WHERE "id" = ${challengeId} FOR UPDATE`;
        const challenge = await tx.recipientAuthorizationChallenge.findFirst({
          where: { id: challengeId, hubPointId, action: ACTION },
        });
        if (!challenge) return { notFound: true };
        const alreadyVerified = challenge.status === "VERIFIED";
        if (!alreadyVerified && (challenge.status !== "ACTIVE" || challenge.emailDeliveryStatus !== "ACCEPTED")) {
          return { blocker: "RECIPIENT_AUTHORIZATION_NOT_ACTIVE" };
        }

        const booking = await tx.parcelBooking.findUnique({
          where: { id: challenge.parcelBookingId },
          select: {
            id: true, status: true, paymentStatus: true,
            recipientHandoffMode: true, recipientHubPointId: true,
          },
        });
        const legs = await tx.deliveryLeg.findMany({
          where: { parcelBookingId: challenge.parcelBookingId },
          orderBy: [{ sequence: "asc" }, { id: "asc" }],
          select: { id: true, sequence: true, status: true, destinationHubPointId: true },
        });
        const finalLeg = legs.at(-1);
        const intake = await tx.hubIntakeRecord.findFirst({
          where: {
            parcelBookingId: challenge.parcelBookingId,
            deliveryLegId: challenge.deliveryLegId,
            hubPointId,
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        });
        const custodyStillHeld = booking
          && booking.paymentStatus === "SUCCEEDED"
          && !["DRAFT", "CANCELLED", "FAILED", "COMPLETED"].includes(booking.status)
          && booking.recipientHandoffMode === "HUB_COLLECTION"
          && booking.recipientHubPointId === hubPointId
          && finalLeg?.id === challenge.deliveryLegId
          && finalLeg.destinationHubPointId === hubPointId
          && !["CANCELLED", "FAILED"].includes(finalLeg.status)
          && intake?.status === "RECEIVED";
        if (!custodyStillHeld) {
          await tx.recipientAuthorizationChallenge.updateMany({
            where: { id: challengeId, hubPointId, status: { in: ["ACTIVE", "VERIFIED"] } },
            data: { status: "REVOKED", revokedAt: now },
          });
          await audit(tx, {
            actorUserId, challengeId, action: "RECIPIENT_AUTHORIZATION_REVOKED_CUSTODY_CHANGED",
            hubPointId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId,
          });
          return { blocker: "RECIPIENT_COLLECTION_CUSTODY_NOT_HELD" };
        }

        if (challenge.expiresAt <= now) {
          await tx.recipientAuthorizationChallenge.updateMany({
            where: { id: challengeId, hubPointId, status: { in: ["ACTIVE", "VERIFIED"] } },
            data: { status: "EXPIRED" },
          });
          return { blocker: "RECIPIENT_AUTHORIZATION_EXPIRED" };
        }

        if (alreadyVerified) {
          return {
            challenge: safeChallenge(challenge),
            recipientAuthorizationVerified: true,
            custodyReleased: false,
            replay: true,
          };
        }
        if (challenge.failedAttempts >= challenge.maxAttempts) {
          await tx.recipientAuthorizationChallenge.updateMany({
            where: { id: challengeId, status: "ACTIVE" },
            data: { status: "LOCKED" },
          });
          return { blocker: "RECIPIENT_AUTHORIZATION_LOCKED" };
        }

        const valid = verifyRecipientAuthorizationCode({
          challengeId, code, expectedHash: challenge.codeHash, secret: hmacSecret,
        });
        if (!valid) {
          const failedAttempts = challenge.failedAttempts + 1;
          const locked = failedAttempts >= challenge.maxAttempts;
          await tx.recipientAuthorizationChallenge.updateMany({
            where: { id: challengeId, status: "ACTIVE", failedAttempts: challenge.failedAttempts },
            data: { failedAttempts, ...(locked ? { status: "LOCKED" } : {}) },
          });
          await audit(tx, {
            actorUserId, challengeId,
            action: locked ? "RECIPIENT_AUTHORIZATION_LOCKED" : "RECIPIENT_AUTHORIZATION_FAILED",
            hubPointId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId,
          });
          return { blocker: locked ? "RECIPIENT_AUTHORIZATION_LOCKED" : "RECIPIENT_AUTHORIZATION_CODE_INVALID", remainingAttempts: Math.max(0, challenge.maxAttempts - failedAttempts) };
        }

        const updated = await tx.recipientAuthorizationChallenge.updateMany({
          where: {
            id: challengeId, hubPointId, status: "ACTIVE",
            emailDeliveryStatus: "ACCEPTED", failedAttempts: challenge.failedAttempts,
            expiresAt: { gt: now },
          },
          data: { status: "VERIFIED", verifiedAt: now },
        });
        if (updated.count !== 1) return { blocker: "RECIPIENT_AUTHORIZATION_STATE_CONFLICT" };
        await audit(tx, {
          actorUserId, challengeId, action: "RECIPIENT_AUTHORIZATION_VERIFIED",
          hubPointId, parcelBookingId: challenge.parcelBookingId, deliveryLegId: challenge.deliveryLegId,
        });
        return {
          challenge: safeChallenge({ ...challenge, status: "VERIFIED", verifiedAt: now }),
          recipientAuthorizationVerified: true,
          custodyReleased: false,
        };
      });
    },
  });
}

function cryptoRandomId() {
  return randomUUID();
}

