import test from "node:test";
import assert from "node:assert/strict";
import { createAuthAccountService } from "../src/modules/auth/auth-account.service.js";

const now = new Date("2026-12-01T12:00:00.000Z");

function makeHarness(overrides = {}) {
  const calls = [];
  const user = overrides.user ?? {
    id: "user-1", fullName: "Test User", email: "test@example.com",
    status: "PENDING", emailVerifiedAt: null,
  };
  const token = overrides.token ?? { id: "token-1", userId: user.id };
  const repository = {
    calls,
    transaction: async callback => callback({ transaction: true }),
    findUserByEmail: async () => Object.hasOwn(overrides, "existingUser") ? overrides.existingUser : user,
    findActiveActionToken: async () => overrides.activeToken === undefined ? token : overrides.activeToken,
    createUser: async data => { calls.push(["createUser", data]); return { id: "user-created", fullName: data.fullName, email: data.email }; },
    createActionToken: async data => { calls.push(["createActionToken", data]); return { id: "token-created" }; },
    consumeActionToken: async input => { calls.push(["consumeActionToken", input]); return { count: overrides.consumeCount ?? 1 }; },
    activateUser: async input => { calls.push(["activateUser", input]); },
    revokeActiveEmailTokens: async input => { calls.push(["revokeActiveEmailTokens", input]); },
    updatePassword: async input => { calls.push(["updatePassword", input]); },
    revokeAllSessions: async input => { calls.push(["revokeAllSessions", input]); },
    consumeOtherResetTokens: async input => { calls.push(["consumeOtherResetTokens", input]); },
  };
  const outboxCalls = [];
  const outbox = {
    enqueueEmailInTransaction: async (tx, message, key) => {
      outboxCalls.push({ tx, message, key });
    },
  };
  const sessionCalls = [];
  const sessions = { revokeAllForUser: async userId => { sessionCalls.push(userId); } };
  const service = createAuthAccountService({
    prismaClient: {},
    repository: Object.assign(repository, overrides.repository ?? {}),
    outbox,
    sessions,
    appBaseUrl: "https://app.example.test",
    clock: () => now,
  });
  return { service, repository, calls, outboxCalls, sessionCalls, user, token };
}

test("registration creates pending user, verification token and outbox email in one transaction", async () => {
  const harness = makeHarness({ existingUser: null });
  const result = await harness.service.register({
    fullName: "<script>alert(1)</script>",
    email: "test@example.com",
    password: "Long-Strong-Password-123",
  });
  assert.equal(result.user.id, "user-created");
  assert.equal(harness.calls[0][0], "createUser");
  assert.equal(harness.calls[0][1].status, "PENDING");
  assert.equal(harness.calls[0][1].role, "CUSTOMER");
  assert.equal(harness.calls[1][0], "createActionToken");
  assert.equal(harness.calls[1][1].purpose, "EMAIL_VERIFICATION");
  assert.equal(harness.outboxCalls.length, 1);
  assert.equal(harness.outboxCalls[0].key, "auth-email-verification-token-created");
  assert.match(harness.outboxCalls[0].message.html, /&lt;script&gt;/);
  assert.equal(result.log.event, "email.verification.queued");
});

test("registration returns the same duplicate-email conflict for pre-check and unique races", async () => {
  const existing = makeHarness({ existingUser: { id: "existing-user" } });
  assert.equal((await existing.service.register({
    fullName: "Existing User", email: "test@example.com", password: "Long-Strong-Password-123",
  })).conflict, "EMAIL_ALREADY_REGISTERED");
  assert.equal(existing.calls.length, 0);

  const race = makeHarness({ existingUser: null, repository: {
    transaction: async () => {
      const error = new Error("unique email");
      error.code = "P2002";
      throw error;
    },
  } });
  assert.equal((await race.service.register({
    fullName: "Racing User", email: "test@example.com", password: "Long-Strong-Password-123",
  })).conflict, "EMAIL_ALREADY_REGISTERED");
});

test("email verification consumes the token and activates the user atomically", async () => {
  const harness = makeHarness();
  const result = await harness.service.verifyEmail({ token: "a".repeat(64) });
  assert.equal(result.verified, true);
  assert.equal(harness.calls[0][0], "consumeActionToken");
  assert.equal(harness.calls[1][0], "activateUser");
  assert.equal(harness.calls[1][1].userId, "user-1");
});

test("email verification fails closed when token consumption loses the race", async () => {
  const harness = makeHarness({ consumeCount: 0 });
  const result = await harness.service.verifyEmail({ token: "a".repeat(64) });
  assert.equal(result.invalid, true);
  assert.equal(harness.calls.some(call => call[0] === "activateUser"), false);
});

test("verification resend preserves generic response for unknown accounts and queues pending accounts", async () => {
  const unknown = makeHarness({ existingUser: null });
  assert.equal((await unknown.service.resendVerification({ email: "unknown@example.com" })).queued, false);
  assert.equal(unknown.outboxCalls.length, 0);

  const pending = makeHarness();
  const result = await pending.service.resendVerification({ email: "test@example.com" });
  assert.equal(result.queued, true);
  assert.ok(pending.calls.some(call => call[0] === "revokeActiveEmailTokens"));
  assert.ok(pending.outboxCalls.some(call => call.key === "auth-email-verification-token-created"));
});

test("password reset request does not reveal whether an account exists", async () => {
  const unknown = makeHarness({ existingUser: null });
  assert.equal((await unknown.service.requestPasswordReset({ email: "unknown@example.com" })).queued, false);
  assert.equal(unknown.outboxCalls.length, 0);

  const inactive = makeHarness({ user: { id: "user-1", status: "PENDING" } });
  assert.equal((await inactive.service.requestPasswordReset({ email: "pending@example.com" })).queued, false);
  assert.equal(inactive.outboxCalls.length, 0);
});

test("password reset creates an expiring token and queues the reset email transactionally", async () => {
  const harness = makeHarness({ user: { id: "user-1", fullName: "Test User", email: "test@example.com", status: "ACTIVE" } });
  const result = await harness.service.requestPasswordReset({ email: "test@example.com" });
  assert.equal(result.queued, true);
  const tokenCall = harness.calls.find(call => call[0] === "createActionToken");
  assert.equal(tokenCall[1].purpose, "PASSWORD_RESET");
  assert.equal(tokenCall[1].expiresAt.getTime(), now.getTime() + 30 * 60 * 1000);
  assert.equal(harness.outboxCalls[0].key, "auth-password-reset-token-created");
});

test("password reset consumes token, changes password and revokes sessions atomically", async () => {
  const harness = makeHarness();
  const result = await harness.service.resetPassword({
    token: "b".repeat(64), password: "Another-Strong-Password-456",
  });
  assert.equal(result.reset, true);
  assert.ok(harness.calls.some(call => call[0] === "updatePassword"));
  assert.ok(harness.calls.some(call => call[0] === "revokeAllSessions"));
  assert.ok(harness.calls.some(call => call[0] === "consumeOtherResetTokens"));
  assert.deepEqual(harness.sessionCalls, ["user-1"]);
});

test("password reset does not change credentials if token consumption loses the race", async () => {
  const harness = makeHarness({ consumeCount: 0 });
  const result = await harness.service.resetPassword({
    token: "c".repeat(64), password: "Another-Strong-Password-456",
  });
  assert.equal(result.invalid, true);
  assert.equal(harness.calls.some(call => call[0] === "updatePassword"), false);
  assert.equal(harness.calls.some(call => call[0] === "revokeAllSessions"), false);
  assert.deepEqual(harness.sessionCalls, []);
});
