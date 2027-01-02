import test from "node:test";
import assert from "node:assert/strict";
import { decryptJobPayload } from "../src/shared/jobs/outbox-crypto.js";
import { createRecipientAuthorizationEmailService } from "../src/modules/custody/recipient-authorization-email.service.js";

const key = Buffer.alloc(32, 8).toString("base64");

test("accountless recipient email is queued in the encrypted outbox without creating a user notification", async () => {
  let upsertInput;
  const tx = { outboxJob: { upsert: async input => { upsertInput = input; return { id: "job_1", status: "PENDING" }; } } };
  const service = createRecipientAuthorizationEmailService({ prismaClient: {}, encryptionKey: key });
  const expiresAt = new Date("2027-01-02T15:00:00.000Z");
  const result = await service.enqueueInTransaction(tx, {
    challengeId: "challenge_1",
    deliveryAttemptId: "delivery_1",
    deliveryVersion: 1,
    deliveryAttemptId: "delivery_1",
    deliveryVersion: 1,
    recipientEmail: "Recipient@Example.com",
    code: "012345",
    bookingReference: "LH-PCL-123",
    hubName: "<script>alert(1)</script>",
    expiresAt,
  });
  const payload = decryptJobPayload(upsertInput.create.encryptedPayload, key);
  assert.deepEqual(result, { id: "job_1", status: "PENDING" });
  assert.equal(upsertInput.create.topic, "email.send");
  assert.equal(upsertInput.create.idempotencyKey, "recipient-hub-collection-delivery_1");
  assert.equal(payload.to, "recipient@example.com");
  assert.equal(payload.recipientAuthorizationChallengeId, "challenge_1");
  assert.equal(payload.recipientAuthorizationDeliveryAttemptId, "delivery_1");
  assert.equal(payload.recipientAuthorizationDeliveryVersion, 1);
  assert.equal(payload.recipientAuthorizationDeliveryAttemptId, "delivery_1");
  assert.equal(payload.recipientAuthorizationDeliveryVersion, 1);
  assert.equal(payload.sensitiveAuthorizationCode, true);
  assert.equal(payload.text.includes("012345"), true);
  assert.equal(payload.html.includes("<script>"), false);
  assert.equal(payload.html.includes("&lt;script&gt;"), true);
  assert.equal(payload.notificationId, undefined);
});

test("accountless recipient email rejects malformed authorization inputs", async () => {
  const service = createRecipientAuthorizationEmailService({ prismaClient: {}, encryptionKey: key });
  assert.throws(() => service.enqueueInTransaction({ outboxJob: { upsert: async () => ({}) } }, {
    challengeId: "challenge_1", deliveryAttemptId: "delivery_1", deliveryVersion: 1, recipientEmail: "person@example.com", code: "123", bookingReference: "REF",
    hubName: "Hub", expiresAt: new Date(),
  }), /six-digit authorization code/);
});
