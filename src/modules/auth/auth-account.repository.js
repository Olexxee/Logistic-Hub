export function createAuthAccountRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    transaction(callback) {
      return prismaClient.$transaction(callback);
    },

    findUserByEmail(email, select, tx = prismaClient) {
      return tx.user.findUnique({ where: { email }, select });
    },

    findActiveActionToken({ tokenHash, purpose, now }) {
      return prismaClient.authActionToken.findFirst({
        where: { tokenHash, purpose, consumedAt: null, expiresAt: { gt: now } },
        select: { id: true, userId: true },
      });
    },

    createUser(data, tx) {
      return tx.user.create({ data, select: { id: true, fullName: true, email: true } });
    },

    createActionToken(data, tx) {
      return tx.authActionToken.create({ data, select: { id: true } });
    },

    consumeActionToken({ id, now }, tx) {
      return tx.authActionToken.updateMany({
        where: { id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
    },

    activateUser({ userId, now }, tx) {
      return tx.user.update({
        where: { id: userId },
        data: { emailVerifiedAt: now, status: "ACTIVE" },
      });
    },

    revokeActiveEmailTokens({ userId, now }, tx) {
      return tx.authActionToken.updateMany({
        where: { userId, purpose: "EMAIL_VERIFICATION", consumedAt: null },
        data: { consumedAt: now },
      });
    },

    updatePassword({ userId, passwordHash }, tx) {
      return tx.user.update({ where: { id: userId }, data: { passwordHash } });
    },

    revokeAllSessions({ userId, now }, tx) {
      return tx.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    },

    consumeOtherResetTokens({ userId, now }, tx) {
      return tx.authActionToken.updateMany({
        where: { userId, purpose: "PASSWORD_RESET", consumedAt: null },
        data: { consumedAt: now },
      });
    },
  };
}
