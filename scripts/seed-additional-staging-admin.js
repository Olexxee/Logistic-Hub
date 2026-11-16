import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createOpaqueToken,
  hashOpaqueToken,
  hashPassword,
} from "../src/modules/auth/auth.crypto.js";

const ENV_FILE = resolve(process.cwd(), ".env.staging.local");
const EXPECTED_DATABASE_HOST = "db.prisma.io";
const EXPECTED_DATABASE_NAME = "postgres";
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

// The explicitly selected staging file is authoritative for this one-off script.
// Override inherited shell variables so a stale APP_STAGE/NODE_ENV cannot block staging.
const envResult = dotenv.config({ path: ENV_FILE, override: true });
if (envResult.error) {
  throw new Error("Could not load .env.staging.local: " + envResult.error.message);
}

export function parseAdditionalAdminArguments(args = []) {
  const allowed = new Set(["--apply", "--confirm-admin-email-control"]);
  for (const arg of args) {
    if (allowed.has(arg) || arg.startsWith("--confirm-staging-database=")) continue;
    throw new Error("Unknown argument: " + arg);
  }

  const confirmations = args.filter((arg) => arg.startsWith("--confirm-staging-database="));
  if (confirmations.length > 1) throw new Error("Provide --confirm-staging-database only once.");
  const confirmedDatabase = confirmations[0]?.slice("--confirm-staging-database=".length) ?? null;
  const apply = args.includes("--apply");
  const emailControlConfirmed = args.includes("--confirm-admin-email-control");

  if ((confirmedDatabase || emailControlConfirmed) && !apply) {
    throw new Error("Confirmation flags are only valid with --apply.");
  }

  return { apply, confirmedDatabase, emailControlConfirmed };
}

export function validateAdditionalAdminConfig(environment = process.env, args = []) {
  const options = parseAdditionalAdminArguments(args);

  if (environment.APP_STAGE !== "staging") {
    throw new Error("Additional Admin seeding is restricted to APP_STAGE=staging.");
  }
  if (environment.NODE_ENV !== "development") {
    throw new Error("Additional Admin seeding requires NODE_ENV=development.");
  }
  if (!environment.DATABASE_URL) throw new Error("DATABASE_URL is required.");

  let databaseUrl;
  try {
    databaseUrl = new URL(environment.DATABASE_URL);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
    throw new Error("DATABASE_URL must use the PostgreSQL protocol.");
  }
  if (databaseUrl.hostname !== EXPECTED_DATABASE_HOST) {
    throw new Error("Additional Admin seeding is restricted to the dedicated staging database host.");
  }

  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, "").split("/")[0] ?? "");
  if (databaseName !== EXPECTED_DATABASE_NAME) {
    throw new Error("Additional Admin seeding is restricted to the expected staging database name.");
  }
  if (!databaseUrl.username || !databaseUrl.password) {
    throw new Error("DATABASE_URL must include database authentication.");
  }

  const email = String(environment.ADDITIONAL_STAGING_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const fullName = String(environment.ADDITIONAL_STAGING_ADMIN_FULL_NAME ?? "").trim();
  const password = String(environment.ADDITIONAL_STAGING_ADMIN_PASSWORD ?? "");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("ADDITIONAL_STAGING_ADMIN_EMAIL must be a valid email address.");
  }
  if (fullName.length < 2 || fullName.length > 160) {
    throw new Error("ADDITIONAL_STAGING_ADMIN_FULL_NAME must contain 2–160 characters.");
  }
  if (password.length < 16 || password.length > 128) {
    throw new Error("ADDITIONAL_STAGING_ADMIN_PASSWORD must contain 16–128 characters.");
  }
  if (options.apply && options.confirmedDatabase !== databaseName) {
    throw new Error("Apply requires --confirm-staging-database=" + databaseName + ".");
  }
  if (options.apply && !options.emailControlConfirmed) {
    throw new Error("Apply requires --confirm-admin-email-control.");
  }

  return {
    ...options,
    database: { host: databaseUrl.hostname, name: databaseName },
    admin: { email, fullName, password },
  };
}

export async function runAdditionalStagingAdminSeed(args = process.argv.slice(2), dependencies = {}) {
  const config = validateAdditionalAdminConfig(dependencies.environment ?? process.env, args);
  const prismaClient = dependencies.prismaClient ?? new PrismaClient();

  try {
    const existingUser = await prismaClient.user.findUnique({
      where: { email: config.admin.email },
      select: { id: true, role: true, status: true },
    });

    if (existingUser) {
      throw new Error(
        "The requested email already belongs to an account (role: "
        + existingUser.role + ", status: " + existingUser.status + "). No changes were made.",
      );
    }

    if (!config.apply) {
      console.log(JSON.stringify({
        mode: "DRY_RUN",
        database: config.database,
        admin: { email: config.admin.email, fullName: config.admin.fullName, role: "ADMIN", status: "PENDING" },
        existingAccountFound: false,
        writesPerformed: false,
        nextStep: "Apply only after reviewing the target and confirming control of the Admin email address.",
      }, null, 2));
      return;
    }

    const passwordHash = await hashPassword(config.admin.password);
    const rawToken = createOpaqueToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS);

    const createdUser = await prismaClient.$transaction(async (tx) => {
      const duplicate = await tx.user.findUnique({
        where: { email: config.admin.email },
        select: { id: true },
      });
      if (duplicate) {
        throw new Error("The email was registered during preflight. No account was created.");
      }

      const user = await tx.user.create({
        data: {
          fullName: config.admin.fullName,
          email: config.admin.email,
          passwordHash,
          role: "ADMIN",
          status: "PENDING",
        },
        select: { id: true, fullName: true, email: true, role: true, status: true },
      });

      await tx.authActionToken.create({
        data: {
          userId: user.id,
          purpose: "EMAIL_VERIFICATION",
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt,
        },
      });

      await tx.operationalAuditEvent.create({
        data: {
          entityType: "USER",
          entityId: user.id,
          action: "STAGING_ADMIN_CREATED",
          reason: "Additional staging administrator provisioned through the guarded staging-only seed script.",
          after: { email: user.email, role: user.role, status: user.status },
          metadata: {
            source: "additional-staging-admin-seed",
            appStage: "staging",
            databaseName: config.database.name,
            emailVerificationRequired: true,
            adminEmailControlAttested: true,
          },
        },
      });

      return user;
    }, {
      isolationLevel: "Serializable",
      maxWait: 10000,
      timeout: 30000,
    });

    console.log("\nAdditional staging Admin created.");
    console.log(JSON.stringify({
      database: config.database,
      account: createdUser,
      verification: {
        required: true,
        endpoint: "POST /api/v1/auth/verify-email",
        token: rawToken,
        expiresAt: expiresAt.toISOString(),
        warning: "This one-time token is sensitive. Do not commit it or share it.",
      },
    }, null, 2));
  } finally {
    if (!dependencies.prismaClient) await prismaClient.$disconnect();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  runAdditionalStagingAdminSeed().catch((error) => {
    console.error("Additional staging Admin seed failed: " + error.message);
    process.exitCode = 1;
  });
}
