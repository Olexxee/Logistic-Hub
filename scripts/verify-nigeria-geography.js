import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { buildNigeriaGeographyVerificationReport } from "../src/modules/geography/nigeria-geography-verification.js";

function fail(message) { throw new Error(message); }

async function run() {
  if (!process.env.DATABASE_URL) fail("DATABASE_URL is required. No database connection was attempted.");
  const url = new URL(process.env.DATABASE_URL);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\\/+/, "").split("/")[0] ?? "");
  if (!databaseName) fail("DATABASE_URL must include a database name.");

  const client = new PrismaClient();
  try {
    const countries = await client.country.findMany({
      where: { OR: [{ code: "NG" }, { name: { equals: "Nigeria", mode: "insensitive" } }] },
      select: { id: true, code: true, name: true, isActive: true },
    });
    const countryIds = countries.map(row => row.id);
    const states = countryIds.length
      ? await client.state.findMany({ where: { countryId: { in: countryIds } }, select: { id: true, countryId: true, code: true, name: true, isActive: true } })
      : [];
    const lgas = states.length
      ? await client.lGA.findMany({ where: { stateId: { in: states.map(row => row.id) } }, select: { id: true, stateId: true, code: true, name: true } })
      : [];
    const report = buildNigeriaGeographyVerificationReport({ countries, states, lgas }, nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE);
    report.database = { host: url.hostname, name: databaseName };
    console.log(JSON.stringify(report, null, 2));
    if (report.outcome !== "MATCHED") process.exitCode = 2;
  } finally {
    await client.$disconnect();
  }
}

run().catch(error => {
  console.error("Nigeria geography verification failed: " + error.message);
  process.exitCode = 1;
});
