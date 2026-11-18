import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createOpaqueToken, hashOpaqueToken } from "../src/modules/auth/auth.crypto.js";

const EXPECTED_HOST = "db.prisma.io";
const EXPECTED_DATABASE = "postgres";
const EMAIL = String(process.env.STAGING_ADMIN_EMAIL ?? "").trim().toLowerCase();
const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-staging-database=postgres");
const prisma = new PrismaClient();

async function main() {
  if (process.env.APP_STAGE !== "staging") throw new Error("APP_STAGE must be staging.");
  if (process.env.NODE_ENV !== "development") throw new Error("NODE_ENV must be development.");
  if (!EMAIL) throw new Error("STAGING_ADMIN_EMAIL is required.");

  const url = new URL(process.env.DATABASE_URL ?? "");
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, "").split("/")[0] ?? "");

  if (url.hostname !== EXPECTED_HOST || database !== EXPECTED_DATABASE) {
    throw new Error("Database target rejected. Expected the dedicated staging database.");
  }

  if (APPLY && !CONFIRM) {
    throw new Error("Apply requires --confirm-staging-database=postgres.");
  }

  const user = await prisma.user.findUnique({
    where: { email: EMAIL },
    select: { id: true, email: true, role: true, status: true, emailVerifiedAt: true }
  });

  if (!user) throw new Error("The configured Admin account was not found.");
  if (user.role !== "ADMIN") throw new Error("Target account is not an Admin.");
  if (user.status !== "PENDING" || user.emailVerifiedAt) {
    throw new Error("Account is not an unverified PENDING Admin. Refusing to modify it.");
  }

  const pendingTokens = await prisma.authActionToken.count({
    where: { userId: user.id, purpose: "EMAIL_VERIFICATION", consumedAt: null }
  });

  if (!APPLY) {
    console.log(JSON.stringify({
      mode: "DRY_RUN",
      database: { host: url.hostname, name: database },
      account: { id: user.id, email: user.email, role: user.role, status: user.status },
      outstandingVerificationTokens: pendingTokens,
      writesPerformed: false,
      nextStep: "Run with --apply --confirm-staging-database=postgres."
    }, null, 2));
    return;
  }

  const rawToken = createOpaqueToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    const current = await tx.user.findUnique({
      where: { id: user.id },
      select: { role: true, status: true, emailVerifiedAt: true }
    });

    if (!current || current.role !== "ADMIN" || current.status !== "PENDING" || current.emailVerifiedAt) {
      throw new Error("Admin account changed after preflight. No token was issued.");
    }

    await tx.authActionToken.updateMany({
      where: {
        userId: user.id,
        purpose: "EMAIL_VERIFICATION",
        consumedAt: null
      },
      data: { consumedAt: now }
    });

    await tx.authActionToken.create({
      data: {
        userId: user.id,
        purpose: "EMAIL_VERIFICATION",
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt
      }
    });

    await tx.operationalAuditEvent.create({
      data: {
        entityType: "USER",
        entityId: user.id,
        action: "STAGING_ADMIN_VERIFICATION_TOKEN_REISSUED",
        reason: "A fresh email-verification token was issued after the original one-time token was lost.",
        after: { email: user.email, role: "ADMIN", status: "PENDING" },
        metadata: {
          source: "staging-admin-token-recovery",
          appStage: "staging",
          databaseName: database,
          invalidatedOutstandingVerificationTokens: pendingTokens
        }
      }
    });
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 30000 });

  console.log(JSON.stringify({
    account: { id: user.id, email: user.email, role: user.role, status: user.status },
    verification: {
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
      endpoint: "POST /api/v1/auth/verify-email",
      note: "Keep this token private. It is displayed only once."
    }
  }, null, 2));
}

main()
  .catch(error => {
    console.error("Admin token recovery failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
