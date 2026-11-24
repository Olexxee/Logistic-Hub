import "../src/config/env.js";
import { prisma } from "../src/db/prisma.js";

try {
  await prisma.$queryRaw`SELECT 1`;
  console.log("SHARED_PRISMA_CONNECTION_SUCCESSFUL");
} catch (error) {
  console.error("SHARED_PRISMA_CONNECTION_FAILED");
  console.error({
    name: error.name,
    code: error.code,
    message: error.message,
    clientVersion: error.clientVersion
  });
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
