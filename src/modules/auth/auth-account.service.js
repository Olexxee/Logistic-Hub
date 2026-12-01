import { createOpaqueToken, hashOpaqueToken, hashPassword } from "./auth.crypto.js";
import { createOutboxService } from "../../shared/jobs/outbox.service.js";
import { createAuthAccountRepository } from "./auth-account.repository.js";

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function emailActionUrl(path, token, baseUrl) {
  const url = new URL(path, baseUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

function maskEmail(address) {
  if (typeof address !== "string") return "unknown";
  const [local, domain] = address.split("@");
  if (!local || !domain) return "unknown";
  return `${local.slice(0, 1)}***@${domain}`;
}

export function createAuthAccountService({
  prismaClient,
  repository = createAuthAccountRepository({ prismaClient }),
  outbox = createOutboxService({ prismaClient }),
  sessions,
  appBaseUrl,
  clock = () => new Date(),
}) {
  if (!sessions) throw new Error("An auth sessions service is required.");

  async function enqueueVerification(tx, user, rawToken, actionTokenId) {
    const verificationUrl = emailActionUrl("/verify-email", rawToken, appBaseUrl);
    await outbox.enqueueEmailInTransaction(tx, {
      to: user.email,
      subject: "Verify your Logistic Hub account",
      html: "<p>Hello " + escapeHtml(user.fullName) + ",</p><p>Verify your email to activate your Logistic Hub account.</p><p><a href=\"" + verificationUrl + "\">Verify email address</a></p><p>This link expires in 24 hours.</p>",
      text: "Hello " + user.fullName + ", verify your Logistic Hub account using this link: " + verificationUrl + ". This link expires in 24 hours.",
      tags: [{ name: "category", value: "account-verification" }],
    }, "auth-email-verification-" + actionTokenId);
  }

  return {
    async register({ fullName, email, password }) {
      const existing = await repository.findUserByEmail(email, { id: true });
      if (existing) return { conflict: "EMAIL_ALREADY_REGISTERED" };

      const passwordHash = await hashPassword(password);
      const rawToken = createOpaqueToken();
      const now = clock();
      try {
        const user = await repository.transaction(async tx => {
          const created = await repository.createUser({
            fullName, email, passwordHash, role: "CUSTOMER", status: "PENDING",
          }, tx);
          const actionToken = await repository.createActionToken({
            userId: created.id,
            purpose: "EMAIL_VERIFICATION",
            tokenHash: hashOpaqueToken(rawToken),
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          }, tx);
          await enqueueVerification(tx, created, rawToken, actionToken.id);
          return created;
        });
        return { user, log: { event: "email.verification.queued", recipient: maskEmail(user.email), userId: user.id } };
      } catch (error) {
        if (error?.code === "P2002") return { conflict: "EMAIL_ALREADY_REGISTERED" };
        throw error;
      }
    },

    async verifyEmail({ token }) {
      const now = clock();
      const actionToken = await repository.findActiveActionToken({
        tokenHash: hashOpaqueToken(token), purpose: "EMAIL_VERIFICATION", now,
      });
      if (!actionToken) return { invalid: true };
      const consumed = await repository.transaction(async tx => {
        const update = await repository.consumeActionToken({ id: actionToken.id, now }, tx);
        if (update.count !== 1) return false;
        await repository.activateUser({ userId: actionToken.userId, now }, tx);
        return true;
      });
      return consumed ? { verified: true } : { invalid: true };
    },

    async resendVerification({ email }) {
      const user = await repository.findUserByEmail(email, {
        id: true, fullName: true, email: true, status: true, emailVerifiedAt: true,
      });
      if (!user || user.status === "ACTIVE" || user.emailVerifiedAt) return { queued: false };

      const rawToken = createOpaqueToken();
      const now = clock();
      await repository.transaction(async tx => {
        await repository.revokeActiveEmailTokens({ userId: user.id, now }, tx);
        const actionToken = await repository.createActionToken({
          userId: user.id,
          purpose: "EMAIL_VERIFICATION",
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        }, tx);
        await enqueueVerification(tx, user, rawToken, actionToken.id);
      });
      return {
        queued: true,
        log: { event: "email.verification.resent.queued", recipient: maskEmail(user.email), userId: user.id },
      };
    },

    async requestPasswordReset({ email }) {
      const user = await repository.findUserByEmail(email, {
        id: true, fullName: true, email: true, status: true,
      });
      if (!user?.email || user.status !== "ACTIVE") return { queued: false };

      const rawToken = createOpaqueToken();
      const now = clock();
      const resetUrl = emailActionUrl("/reset-password", rawToken, appBaseUrl);
      await repository.transaction(async tx => {
        const actionToken = await repository.createActionToken({
          userId: user.id,
          purpose: "PASSWORD_RESET",
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
        }, tx);
        await outbox.enqueueEmailInTransaction(tx, {
          to: user.email,
          subject: "Reset your Logistic Hub password",
          html: "<p>Hello " + escapeHtml(user.fullName) + ",</p><p>Use the link below to reset your password.</p><p><a href=\"" + resetUrl + "\">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>",
          text: "Reset your Logistic Hub password using this link: " + resetUrl + ". This link expires in 30 minutes.",
          tags: [{ name: "category", value: "password-reset" }],
        }, "auth-password-reset-" + actionToken.id);
      });
      return {
        queued: true,
        log: { event: "email.password-reset.queued", recipient: maskEmail(user.email), userId: user.id },
      };
    },

    async resetPassword({ token, password }) {
      const now = clock();
      const actionToken = await repository.findActiveActionToken({
        tokenHash: hashOpaqueToken(token), purpose: "PASSWORD_RESET", now,
      });
      if (!actionToken) return { invalid: true };

      const passwordHash = await hashPassword(password);
      const reset = await repository.transaction(async tx => {
        const consumed = await repository.consumeActionToken({ id: actionToken.id, now }, tx);
        if (consumed.count !== 1) return false;
        await repository.updatePassword({ userId: actionToken.userId, passwordHash }, tx);
        await repository.revokeAllSessions({ userId: actionToken.userId, now }, tx);
        await repository.consumeOtherResetTokens({ userId: actionToken.userId, now }, tx);
        return true;
      });
      if (!reset) return { invalid: true };
      await sessions.revokeAllForUser(actionToken.userId);
      return { reset: true };
    },
  };
}
