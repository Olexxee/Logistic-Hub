import { PrismaClient } from "@prisma/client";

const rawUrl = process.env.DATABASE_URL;

if (!rawUrl) {
  throw new Error("DATABASE_URL is missing.");
}

const url = new URL(rawUrl);

console.log("DIAGNOSTIC CONFIGURATION");
console.log({
  nodeVersion: process.version,
  prismaClientVersion: "6.19.0",
  protocol: url.protocol,
  host: url.hostname,
  port: url.port || "default",
  database: url.pathname.replace(/^\/+/, ""),
  queryParameterNames: [...url.searchParams.keys()],
  safeConnectionOptions: {
    sslmode: url.searchParams.get("sslmode"),
    connect_timeout: url.searchParams.get("connect_timeout"),
    pool_timeout: url.searchParams.get("pool_timeout"),
    connection_limit: url.searchParams.get("connection_limit"),
    pgbouncer: url.searchParams.get("pgbouncer")
  }
});

const prisma = new PrismaClient({
  log: ["error", "warn"]
});

try {
  await prisma.$connect();
  console.log("PRISMA_CONNECTION_SUCCESSFUL");
} catch (error) {
  console.error("PRISMA_CONNECTION_FAILED");
  console.error({
    name: error.name,
    code: error.errorCode,
    message: error.message,
    cause: error.cause
  });
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
