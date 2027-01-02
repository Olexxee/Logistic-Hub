import test from "node:test";
import assert from "node:assert/strict";
import { encryptJobPayload } from "../src/shared/jobs/outbox-crypto.js";
import { createOutboxWorker } from "../src/shared/jobs/outbox-worker.service.js";

const key = Buffer.alloc(32, 5).toString("base64");

test("worker sends an encrypted email job and marks it successful", async () => {
  const payload = { to: "customer@example.com", subject: "Hello", text: "World", notificationId: "notification_1" };
  const calls = { sent: [], jobUpdates: [], notificationUpdates: [], logs: [] };
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_1", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "email-1", attempts: 1,
    }],
    outboxJob: { updateMany: async (input) => { calls.jobUpdates.push(input); return { count: 1 }; } },
    notification: { updateMany: async (input) => { calls.notificationUpdates.push(input); return { count: 1 }; } },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async (input) => { calls.sent.push(input); return { id: "resend_1" }; } },
    logger: { info: (entry) => calls.logs.push(entry) },
    workerId: "worker_1", encryptionKey: key,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "SUCCEEDED");
  assert.equal(calls.sent[0].idempotencyKey, "email-1");
  assert.equal(calls.notificationUpdates[0].data.emailStatus, "SENT");
  assert.equal(calls.jobUpdates[0].data.status, "SUCCEEDED");
  assert.equal(calls.logs[0].event, "outbox.email.sent");
  assert.equal(calls.logs[0].recipient, "c***@example.com");
  assert.equal(calls.logs[0].providerId, "resend_1");
  assert.equal(JSON.stringify(calls.logs).includes("World"), false);
});

test("worker retries provider failures and does not expose email payloads in logs", async () => {
  const payload = { to: "customer@example.com", subject: "Hello", text: "private body" };
  const logged = [];
  const emailLogs = [];
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_2", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "email-2", attempts: 1,
    }],
    outboxJob: { updateMany: async (input) => { logged.push(input); return { count: 1 }; } },
    notification: { updateMany: async () => ({ count: 1 }) },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async () => { const error = new Error("provider down"); error.code = "EMAIL_PROVIDER_UNAVAILABLE"; throw error; } },
    logger: { error: (entry) => emailLogs.push(entry) },
    workerId: "worker_2", encryptionKey: key,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "PENDING");
  assert.equal(logged.some((entry) => JSON.stringify(entry).includes("private body")), false);
  assert.equal(emailLogs[0].event, "outbox.email.failed");
  assert.equal(emailLogs[0].recipient, "c***@example.com");
  assert.equal(JSON.stringify(emailLogs).includes("private body"), false);
  assert.equal(logged.find((entry) => entry.data)?.data.status, "PENDING");
});

test("worker accepts a recipient authorization email, records provider acceptance and erases the encrypted code payload", async () => {
  const payload = {
    to: "recipient@example.com", subject: "Collection code", text: "Your code is TEST_CODE",
    recipientAuthorizationChallengeId: "challenge_1", recipientAuthorizationDeliveryAttemptId: "attempt_1", recipientAuthorizationDeliveryVersion: 1, sensitiveAuthorizationCode: true,
  };
  const calls = { sent: [], jobUpdates: [], challengeUpdates: [], attemptUpdates: [] };
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_auth_1", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "recipient-hub-collection-attempt_1", attempts: 1,
    }],
    recipientAuthorizationDeliveryAttempt: { updateMany: async input => { calls.attemptUpdates.push(input); return { count: 1 }; } },
    recipientAuthorizationChallenge: {
      findUnique: async () => ({
        id: "challenge_1", status: "PENDING_DELIVERY", emailDeliveryStatus: "PENDING",
        expiresAt: new Date("2027-01-02T16:00:00.000Z"), deliveryVersion: 1,
      }),
      updateMany: async input => { calls.challengeUpdates.push(input); return { count: 1 }; },
    },
    outboxJob: { updateMany: async input => { calls.jobUpdates.push(input); return { count: 1 }; } },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async input => { calls.sent.push(input); return { id: "resend_auth_1" }; } },
    logger: { info: () => {} },
    clock: () => new Date("2027-01-02T15:00:00.000Z"),
    workerId: "worker_auth_1", encryptionKey: key,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "SUCCEEDED");
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0].recipientAuthorizationChallengeId, undefined);
  assert.equal(calls.sent[0].recipientAuthorizationDeliveryAttemptId, undefined);
  assert.equal(calls.sent[0].recipientAuthorizationDeliveryVersion, undefined);
  assert.equal(calls.attemptUpdates[0].data.deliveryStatus, "ACCEPTED");
  assert.equal(calls.sent[0].sensitiveAuthorizationCode, undefined);
  assert.equal(calls.challengeUpdates[0].data.status, "ACTIVE");
  assert.equal(calls.challengeUpdates[0].data.emailDeliveryStatus, "ACCEPTED");
  assert.equal(calls.challengeUpdates[0].data.emailProviderMessageId, "resend_auth_1");
  assert.equal(calls.jobUpdates[0].data.encryptedPayload, "");
});

test("worker does not send a recipient authorization code for a revoked challenge", async () => {
  const payload = {
    to: "recipient@example.com", subject: "Collection code", text: "Your code is TEST_CODE",
    recipientAuthorizationChallengeId: "challenge_revoked", sensitiveAuthorizationCode: true,
  };
  const calls = { sent: [], jobUpdates: [] };
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_auth_2", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "recipient-hub-collection-revoked", attempts: 1,
    }],
    recipientAuthorizationChallenge: {
      findUnique: async () => ({
        id: "challenge_revoked", status: "REVOKED", emailDeliveryStatus: "PENDING",
        expiresAt: new Date("2027-01-02T16:00:00.000Z"), deliveryVersion: 1,
      }),
    },
    outboxJob: { updateMany: async input => { calls.jobUpdates.push(input); return { count: 1 }; } },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async input => { calls.sent.push(input); return { id: "should_not_send" }; } },
    logger: { info: () => {} },
    workerId: "worker_auth_2", encryptionKey: key,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "DEAD");
  assert.equal(calls.sent.length, 0);
  assert.equal(calls.jobUpdates[0].data.encryptedPayload, "");
});

test("worker marks recipient authorization delivery failed after terminal provider failure and erases the code", async () => {
  const payload = {
    to: "recipient@example.com", subject: "Collection code", text: "Your code is TEST_CODE",
    recipientAuthorizationChallengeId: "challenge_failed", recipientAuthorizationDeliveryAttemptId: "attempt_failed", recipientAuthorizationDeliveryVersion: 1, sensitiveAuthorizationCode: true,
  };
  const calls = { challengeUpdates: [], jobUpdates: [], attemptUpdates: [] };
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_auth_3", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "recipient-hub-collection-failed", attempts: 1,
    }],
    recipientAuthorizationDeliveryAttempt: { updateMany: async input => { calls.attemptUpdates.push(input); return { count: 1 }; } },
    recipientAuthorizationChallenge: {
      findUnique: async () => ({
        id: "challenge_failed", status: "PENDING_DELIVERY", emailDeliveryStatus: "PENDING",
        expiresAt: new Date("2027-01-02T16:00:00.000Z"), deliveryVersion: 1,
      }),
      updateMany: async input => { calls.challengeUpdates.push(input); return { count: 1 }; },
    },
    outboxJob: { updateMany: async input => { calls.jobUpdates.push(input); return { count: 1 }; } },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async () => { const error = new Error("provider unavailable"); error.code = "EMAIL_PROVIDER_UNAVAILABLE"; throw error; } },
    logger: { error: () => {} },
    clock: () => new Date("2027-01-02T15:00:00.000Z"),
    workerId: "worker_auth_3", encryptionKey: key, maxAttempts: 1,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "DEAD");
  assert.equal(calls.challengeUpdates[0].data.status, "DELIVERY_FAILED");
  assert.equal(calls.challengeUpdates[0].data.emailDeliveryStatus, "FAILED");
  assert.equal(calls.attemptUpdates[0].data.deliveryStatus, "FAILED");
  assert.equal(calls.jobUpdates[0].data.encryptedPayload, "");
});

test("worker discards an older queued code after a resend advances the challenge version", async () => {
  const payload = {
    to: "recipient@example.com", subject: "Collection code", text: "Old code",
    recipientAuthorizationChallengeId: "challenge_versioned",
    recipientAuthorizationDeliveryAttemptId: "attempt_old",
    recipientAuthorizationDeliveryVersion: 1,
    sensitiveAuthorizationCode: true,
  };
  const calls = { sent: [], attempts: [], jobs: [] };
  const prismaClient = {
    $queryRaw: async () => [{
      id: "job_old", topic: "email.send", encryptedPayload: encryptJobPayload(payload, key),
      idempotencyKey: "recipient-hub-collection-attempt_old", attempts: 1,
    }],
    recipientAuthorizationChallenge: {
      findUnique: async () => ({
        id: "challenge_versioned", status: "PENDING_DELIVERY", emailDeliveryStatus: "PENDING",
        expiresAt: new Date("2027-01-02T16:00:00.000Z"), deliveryVersion: 2,
      }),
    },
    recipientAuthorizationDeliveryAttempt: {
      updateMany: async input => { calls.attempts.push(input); return { count: 1 }; },
    },
    outboxJob: { updateMany: async input => { calls.jobs.push(input); return { count: 1 }; } },
  };
  const worker = createOutboxWorker({
    prismaClient,
    email: { send: async input => { calls.sent.push(input); return { id: "should_not_send" }; } },
    logger: { info: () => {} },
    workerId: "worker_old", encryptionKey: key,
  });
  const result = await worker.runOnce();
  assert.equal(result[0].status, "DEAD");
  assert.equal(calls.sent.length, 0);
  assert.equal(calls.attempts[0].data.deliveryStatus, "SUPERSEDED");
  assert.equal(calls.jobs[0].data.encryptedPayload, "");
});
