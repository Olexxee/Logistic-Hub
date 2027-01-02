import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

const CODE_PATTERN = /^\d{6}$/;

function requireSecret(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    const error = new Error("A recipient authorization HMAC secret of at least 32 characters is required.");
    error.code = "RECIPIENT_AUTHORIZATION_SECRET_NOT_CONFIGURED";
    throw error;
  }
  return secret;
}

function digest(value, secret) {
  return createHmac("sha256", requireSecret(secret)).update(value, "utf8").digest("hex");
}

export function generateRecipientAuthorizationCode({ randomIntImpl = randomInt } = {}) {
  return String(randomIntImpl(0, 1_000_000)).padStart(6, "0");
}

export function hashRecipientAuthorizationCode({ challengeId, code, secret }) {
  if (typeof challengeId !== "string" || !challengeId.trim() || !CODE_PATTERN.test(code ?? "")) {
    throw new TypeError("A challenge ID and six-digit authorization code are required.");
  }
  return digest(`recipient-hub-collection:${challengeId}:${code}`, secret);
}

export function hashRecipientAuthorizationRequestIp({ ip, secret }) {
  if (typeof ip !== "string" || !ip.trim()) return null;
  return digest(`recipient-request-ip:${ip.trim()}`, secret);
}

export function hashRecipientAuthorizationContact({ email, secret }) {
  if (typeof email !== "string" || !email.trim()) {
    throw new TypeError("A recipient email address is required.");
  }
  return digest(`recipient-contact:${email.trim().toLowerCase()}`, secret);
}

export function verifyRecipientAuthorizationContactHash({ email, expectedHash, secret }) {
  if (typeof email !== "string" || !/^[a-f0-9]{64}$/i.test(expectedHash ?? "")) return false;
  const actual = Buffer.from(hashRecipientAuthorizationContact({ email, secret }), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function verifyRecipientAuthorizationCode({ challengeId, code, expectedHash, secret }) {
  if (!CODE_PATTERN.test(code ?? "") || !/^[a-f0-9]{64}$/i.test(expectedHash ?? "")) return false;
  const actual = Buffer.from(hashRecipientAuthorizationCode({ challengeId, code, secret }), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
