import test from "node:test";
import assert from "node:assert/strict";
import {
  generateRecipientAuthorizationCode,
  hashRecipientAuthorizationCode,
  hashRecipientAuthorizationContact,
  verifyRecipientAuthorizationContactHash,
  verifyRecipientAuthorizationCode,
} from "../src/modules/custody/recipient-authorization.crypto.js";

const secret = "test-only-recipient-authorization-secret-32";

test("authorization code generation always produces a six-digit zero-padded code", () => {
  assert.equal(generateRecipientAuthorizationCode({ randomIntImpl: () => 7 }), "000007");
  assert.equal(generateRecipientAuthorizationCode({ randomIntImpl: () => 999999 }), "999999");
});

test("authorization code HMAC is challenge-scoped and verifies in constant-time comparison", () => {
  const codeHash = hashRecipientAuthorizationCode({ challengeId: "challenge_1", code: "123456", secret });
  assert.equal(verifyRecipientAuthorizationCode({ challengeId: "challenge_1", code: "123456", expectedHash: codeHash, secret }), true);
  assert.equal(verifyRecipientAuthorizationCode({ challengeId: "challenge_2", code: "123456", expectedHash: codeHash, secret }), false);
  assert.equal(verifyRecipientAuthorizationCode({ challengeId: "challenge_1", code: "123457", expectedHash: codeHash, secret }), false);
});

test("recipient contact HMAC normalizes case and whitespace without storing the address", () => {
  const first = hashRecipientAuthorizationContact({ email: " Person@Example.com ", secret });
  const second = hashRecipientAuthorizationContact({ email: "person@example.com", secret });
  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first.includes("person"), false);
});

test("authorization HMAC operations fail closed without a sufficiently strong secret", () => {
  assert.throws(() => hashRecipientAuthorizationCode({ challengeId: "challenge_1", code: "123456", secret: "short" }), {
    code: "RECIPIENT_AUTHORIZATION_SECRET_NOT_CONFIGURED",
  });
});

test("recipient contact HMAC verification is constant-time and rejects a changed email snapshot", () => {
  const expectedHash = hashRecipientAuthorizationContact({ email: "person@example.com", secret });
  assert.equal(verifyRecipientAuthorizationContactHash({ email: " Person@Example.com ", expectedHash, secret }), true);
  assert.equal(verifyRecipientAuthorizationContactHash({ email: "other@example.com", expectedHash, secret }), false);
});
