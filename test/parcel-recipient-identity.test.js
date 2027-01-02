import test from "node:test";
import assert from "node:assert/strict";
import { resolveRecipientIdentity } from "../src/modules/parcels/parcel-bookings.service.js";

test("different recipient keeps the supplied booking email without querying a platform account", async () => {
  const result = await resolveRecipientIdentity({
    tx: { user: { findUnique: async () => { throw new Error("must not query a user"); } } },
    senderId: "sender_1",
    input: { recipientIsSender: false, recipientEmail: "  Recipient@Example.com " },
    recipientHandoffMode: "HUB_COLLECTION",
  });
  assert.deepEqual(result, {
    recipientIsSender: false,
    recipientEmail: "recipient@example.com",
  });
});

test("self-recipient resolves the verified active sender email server-side", async () => {
  let query;
  const result = await resolveRecipientIdentity({
    tx: { user: { findUnique: async args => {
      query = args;
      return {
        email: " Sender@Example.com ",
        emailVerifiedAt: new Date("2027-01-01T00:00:00.000Z"),
        status: "ACTIVE",
      };
    } } },
    senderId: "sender_1",
    input: { recipientIsSender: true, recipientEmail: "attacker@example.com" },
    recipientHandoffMode: "HUB_COLLECTION",
  });
  assert.deepEqual(query, {
    where: { id: "sender_1" },
    select: { email: true, emailVerifiedAt: true, status: true },
  });
  assert.deepEqual(result, {
    recipientIsSender: true,
    recipientEmail: "sender@example.com",
  });
});

test("self-recipient hub collection rejects an unverified sender email", async () => {
  await assert.rejects(
    resolveRecipientIdentity({
      tx: { user: { findUnique: async () => ({
        email: "sender@example.com",
        emailVerifiedAt: null,
        status: "ACTIVE",
      }) } },
      senderId: "sender_1",
      input: { recipientIsSender: true },
      recipientHandoffMode: "HUB_COLLECTION",
    }),
    error => error.code === "SELF_RECIPIENT_EMAIL_VERIFICATION_REQUIRED",
  );
});

test("self-recipient doorstep booking remains possible without a verified email snapshot", async () => {
  const result = await resolveRecipientIdentity({
    tx: { user: { findUnique: async () => ({
      email: "sender@example.com",
      emailVerifiedAt: null,
      status: "ACTIVE",
    }) } },
    senderId: "sender_1",
    input: { recipientIsSender: true },
    recipientHandoffMode: "DOORSTEP_DELIVERY",
  });
  assert.deepEqual(result, {
    recipientIsSender: true,
    recipientEmail: null,
  });
});
