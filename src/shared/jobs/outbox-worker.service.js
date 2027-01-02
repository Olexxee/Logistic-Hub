import { randomUUID } from "node:crypto";
import { decryptJobPayload } from "./outbox-crypto.js";

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 8;

function retryDelayMs(attempt) {
  return Math.min(60 * 60_000, 1_000 * (2 ** Math.max(0, attempt - 1)));
}

function maskEmail(value) {
  const address = Array.isArray(value) ? value[0] : value;
  if (typeof address !== "string") return "unknown";
  const [local, domain] = address.split("@");
  if (!local || !domain) return "unknown";
  return `${local.slice(0, 1)}***@${domain}`;
}

export function createOutboxWorker({
  prismaClient,
  email,
  logger = console,
  clock = () => new Date(),
  workerId = randomUUID(),
  batchSize = DEFAULT_BATCH_SIZE,
  leaseMs = DEFAULT_LEASE_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  encryptionKey,
}) {
  if (!prismaClient || !email) throw new Error("Prisma and an email provider are required.");

  async function claimJobs() {
    return prismaClient.$queryRaw`
      WITH candidates AS (
        SELECT "id"
        FROM "outbox_jobs"
        WHERE (
          "status" = 'PENDING' AND "availableAt" <= ${clock()}
        ) OR (
          "status" = 'PROCESSING' AND "lockedAt" < ${new Date(clock().getTime() - leaseMs)}
        )
        ORDER BY "availableAt" ASC, "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      )
      UPDATE "outbox_jobs" AS jobs
      SET "status" = 'PROCESSING',
          "lockedAt" = ${clock()},
          "lockedBy" = ${workerId},
          "attempts" = jobs."attempts" + 1,
          "updatedAt" = ${clock()}
      FROM candidates
      WHERE jobs."id" = candidates."id"
      RETURNING jobs."id", jobs."topic", jobs."encryptedPayload", jobs."idempotencyKey", jobs."attempts"
    `;
  }

  async function processJob(job) {
    const startedAt = Date.now();
    let payload;
    try {
      if (job.topic !== "email.send") {
        const error = new Error("Unsupported outbox topic.");
        error.code = "UNSUPPORTED_OUTBOX_TOPIC";
        throw error;
      }
      payload = decryptJobPayload(job.encryptedPayload, encryptionKey);
      if (payload.recipientAuthorizationChallengeId) {
        const challenge = await prismaClient.recipientAuthorizationChallenge.findUnique({
          where: { id: payload.recipientAuthorizationChallengeId },
          select: { id: true, status: true, emailDeliveryStatus: true, expiresAt: true, deliveryVersion: true },
        });
        if (challenge && challenge.deliveryVersion !== payload.recipientAuthorizationDeliveryVersion) {
          if (payload.recipientAuthorizationDeliveryAttemptId) {
            await prismaClient.recipientAuthorizationDeliveryAttempt.updateMany({
              where: { id: payload.recipientAuthorizationDeliveryAttemptId, deliveryStatus: "PENDING" },
              data: { deliveryStatus: "SUPERSEDED", errorCode: "CHALLENGE_DELIVERY_VERSION_SUPERSEDED" },
            });
          }
          await prismaClient.outboxJob.updateMany({
            where: { id: job.id, status: "PROCESSING", lockedBy: workerId },
            data: { status: "DEAD", processedAt: clock(), lockedAt: null, lockedBy: null, lastErrorCode: "CHALLENGE_DELIVERY_VERSION_SUPERSEDED", encryptedPayload: "" },
          });
          return { id: job.id, status: "DEAD", errorCode: "CHALLENGE_DELIVERY_VERSION_SUPERSEDED" };
        }
        if (challenge?.status === "ACTIVE" && challenge.emailDeliveryStatus === "ACCEPTED") {
          if (payload.recipientAuthorizationDeliveryAttemptId) {
            await prismaClient.recipientAuthorizationDeliveryAttempt.updateMany({
              where: { id: payload.recipientAuthorizationDeliveryAttemptId, deliveryStatus: "PENDING" },
              data: { deliveryStatus: "ACCEPTED", providerMessageId: challenge.emailProviderMessageId ?? null, errorCode: null },
            });
          }
          await prismaClient.outboxJob.updateMany({
            where: { id: job.id, status: "PROCESSING", lockedBy: workerId },
            data: { status: "SUCCEEDED", processedAt: clock(), lockedAt: null, lockedBy: null, lastErrorCode: null, encryptedPayload: "" },
          });
          return { id: job.id, status: "SUCCEEDED", providerId: null, replay: true };
        }
        if (!challenge || challenge.status !== "PENDING_DELIVERY"
          || challenge.emailDeliveryStatus !== "PENDING" || challenge.expiresAt <= clock()) {
          if (challenge?.status === "PENDING_DELIVERY" && challenge.expiresAt <= clock()) {
            await prismaClient.recipientAuthorizationChallenge.updateMany({
              where: { id: challenge.id, status: "PENDING_DELIVERY", deliveryVersion: payload.recipientAuthorizationDeliveryVersion },
              data: { status: "EXPIRED", emailDeliveryStatus: "FAILED", emailErrorCode: "CHALLENGE_EXPIRED_BEFORE_SEND" },
            });
          }
          if (payload.recipientAuthorizationDeliveryAttemptId) {
            await prismaClient.recipientAuthorizationDeliveryAttempt.updateMany({
              where: { id: payload.recipientAuthorizationDeliveryAttemptId, deliveryStatus: "PENDING" },
              data: { deliveryStatus: "SUPERSEDED", errorCode: "RECIPIENT_CHALLENGE_NOT_SENDABLE" },
            });
          }
          await prismaClient.outboxJob.updateMany({
            where: { id: job.id, status: "PROCESSING", lockedBy: workerId },
            data: { status: "DEAD", processedAt: clock(), lockedAt: null, lockedBy: null, lastErrorCode: "RECIPIENT_CHALLENGE_NOT_SENDABLE", encryptedPayload: "" },
          });
          return { id: job.id, status: "DEAD", errorCode: "RECIPIENT_CHALLENGE_NOT_SENDABLE" };
        }
      }
      const emailPayload = { ...payload };
      delete emailPayload.notificationId;
      delete emailPayload.recipientAuthorizationChallengeId;
      delete emailPayload.recipientAuthorizationDeliveryAttemptId;
      delete emailPayload.recipientAuthorizationDeliveryVersion;
      delete emailPayload.sensitiveAuthorizationCode;
      const result = await email.send({ ...emailPayload, idempotencyKey: job.idempotencyKey });
      if (payload.notificationId) {
        await prismaClient.notification.updateMany({
          where: { id: payload.notificationId, emailStatus: "PENDING" },
          data: { emailStatus: "SENT", emailSentAt: clock(), emailProviderId: result?.id ?? null, emailErrorCode: null },
        });
      }
      if (payload.recipientAuthorizationChallengeId) {
        await prismaClient.recipientAuthorizationChallenge.updateMany({
          where: {
            id: payload.recipientAuthorizationChallengeId,
            status: "PENDING_DELIVERY",
            emailDeliveryStatus: "PENDING",
            deliveryVersion: payload.recipientAuthorizationDeliveryVersion,
            expiresAt: { gt: clock() },
          },
          data: {
            status: "ACTIVE",
            emailDeliveryStatus: "ACCEPTED",
            emailProviderMessageId: result?.id ?? null,
            emailErrorCode: null,
            lastSentAt: clock(),
          },
        });
        if (payload.recipientAuthorizationDeliveryAttemptId) {
          await prismaClient.recipientAuthorizationDeliveryAttempt.updateMany({
            where: { id: payload.recipientAuthorizationDeliveryAttemptId, deliveryStatus: "PENDING" },
            data: { deliveryStatus: "ACCEPTED", providerMessageId: result?.id ?? null, errorCode: null },
          });
        }
      }
      await prismaClient.outboxJob.updateMany({
        where: { id: job.id, status: "PROCESSING", lockedBy: workerId },
        data: {
          status: "SUCCEEDED",
          processedAt: clock(),
          lockedAt: null,
          lockedBy: null,
          lastErrorCode: null,
          ...(payload.sensitiveAuthorizationCode ? { encryptedPayload: "" } : {}),
        },
      });
      logger.info?.({
        event: "outbox.email.sent",
        jobId: job.id,
        recipient: maskEmail(payload.to),
        subject: payload.subject,
        providerId: result?.id ?? null,
        durationMs: Date.now() - startedAt,
      }, "Email accepted by provider");
      return { id: job.id, status: "SUCCEEDED", providerId: result?.id ?? null };
    } catch (error) {
      const terminal = job.attempts >= maxAttempts;
      const code = typeof error?.code === "string" ? error.code.slice(0, 80) : "EMAIL_DELIVERY_FAILED";
      if (terminal) {
        try {
          const terminalPayload = decryptJobPayload(job.encryptedPayload, encryptionKey);
          if (terminalPayload.notificationId) {
            await prismaClient.notification.updateMany({
              where: { id: terminalPayload.notificationId, emailStatus: "PENDING" },
              data: { emailStatus: "FAILED", emailErrorCode: code },
            });
          }
          if (terminalPayload.recipientAuthorizationChallengeId) {
            await prismaClient.recipientAuthorizationChallenge.updateMany({
              where: {
                id: terminalPayload.recipientAuthorizationChallengeId,
                status: "PENDING_DELIVERY",
                emailDeliveryStatus: "PENDING",
                deliveryVersion: terminalPayload.recipientAuthorizationDeliveryVersion,
              },
              data: { status: "DELIVERY_FAILED", emailDeliveryStatus: "FAILED", emailErrorCode: code },
            });
          }
          if (terminalPayload.recipientAuthorizationDeliveryAttemptId) {
            await prismaClient.recipientAuthorizationDeliveryAttempt.updateMany({
              where: { id: terminalPayload.recipientAuthorizationDeliveryAttemptId, deliveryStatus: "PENDING" },
              data: { deliveryStatus: "FAILED", errorCode: code },
            });
          }
        } catch {
          // A corrupt payload is dead-lettered without exposing its contents.
        }
      }
      const update = await prismaClient.outboxJob.updateMany({
        where: { id: job.id, status: "PROCESSING", lockedBy: workerId },
        data: {
          status: terminal ? "DEAD" : "PENDING",
          availableAt: new Date(clock().getTime() + retryDelayMs(job.attempts)),
          lockedAt: null,
          lockedBy: null,
          lastErrorCode: code,
          ...(terminal && payload?.sensitiveAuthorizationCode ? { encryptedPayload: "" } : {}),
        },
      });
      logger.error?.({
        event: "outbox.email.failed",
        jobId: job.id,
        recipient: maskEmail(payload?.to),
        subject: payload?.subject,
        attempt: job.attempts,
        terminal,
        errorName: error?.name,
        errorCode: code,
        message: error?.message,
        providerStatus: Number.isInteger(error?.status) ? error.status : undefined,
        providerCode: typeof error?.providerCode === "string" ? error.providerCode : undefined,
        providerMessage: typeof error?.providerMessage === "string" ? error.providerMessage : undefined,
        updated: update.count === 1,
        durationMs: Date.now() - startedAt,
      }, terminal ? "Email moved to dead-letter queue" : "Email delivery failed; retry scheduled");
      return { id: job.id, status: terminal ? "DEAD" : "PENDING", errorCode: code };
    }
  }

  return Object.freeze({
    workerId,
    async runOnce() {
      const jobs = await claimJobs();
      const results = [];
      for (const job of jobs) results.push(await processJob(job));
      return results;
    },
  });
}
