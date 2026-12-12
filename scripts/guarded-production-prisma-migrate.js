import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";

export const EXPECTED_PRODUCTION_MIGRATION = "20261130130000_provisional_admin_operational_scopes";
const MIGRATIONS_DIRECTORY = resolve("prisma/migrations");

export function getPendingMigrationNames(migrationNames, historyRows) {
  const available = new Set(migrationNames);
  const unknownApplied = historyRows.filter(
    row => row.finished_at && !row.rolled_back_at && !available.has(row.migration_name),
  );
  if (unknownApplied.length) {
    throw new Error(
      "Production contains successful migrations missing from this checkout: " +
      unknownApplied.map(row => row.migration_name).join(", "),
    );
  }
  const unresolved = historyRows.filter(row => !row.finished_at && !row.rolled_back_at);
  if (unresolved.length) {
    throw new Error(
      "Production migration history contains unresolved failed migrations: " +
      unresolved.map(row => row.migration_name).join(", "),
    );
  }
  const applied = new Set(
    historyRows
      .filter(row => row.finished_at && !row.rolled_back_at)
      .map(row => row.migration_name),
  );
  return [...migrationNames].sort().filter(name => !applied.has(name));
}

function migrationNamesOnDisk() {
  return readdirSync(MIGRATIONS_DIRECTORY, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(MIGRATIONS_DIRECTORY, entry.name, "migration.sql")))
    .map(entry => entry.name)
    .sort();
}

function runPrisma(args) {
  const result = spawnSync("npx", ["prisma", ...args], { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Prisma command failed: prisma ${args.join(" ")} (exit ${result.status ?? "unknown"}).`);
  }
}

function assertProductionConnection() {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL must be supplied from the protected production environment secret.");
  const url = new URL(raw);
  if (!url.hostname.endsWith(".neon.tech") || url.hostname.includes("-pooler")) {
    throw new Error("Production migrations require the direct, unpooled Neon connection string.");
  }
  if (decodeURIComponent(url.pathname.replace(/^\//, "")) !== "neondb") {
    throw new Error("Refusing to migrate: the target database must be neondb.");
  }
}

async function readMigrationState(prisma) {
  const [historyRows, tableRows] = await Promise.all([
    prisma.$queryRaw`SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations"`,
    prisma.$queryRaw`SELECT to_regclass('public.administrative_boundary_operational_scopes')::text AS table_name`,
  ]);
  return { historyRows, tableExists: Boolean(tableRows[0]?.table_name) };
}

async function main() {
  if (process.env.CONFIRM_PRODUCTION_MIGRATION !== "APPLY-OSUN-OPERATIONAL-SCOPE-SCHEMA") {
    throw new Error("The exact production migration confirmation was not supplied.");
  }
  assertProductionConnection();

  const migrationPath = join(MIGRATIONS_DIRECTORY, EXPECTED_PRODUCTION_MIGRATION, "migration.sql");
  if (!existsSync(migrationPath)) throw new Error("The expected committed migration file is missing.");
  const migrationSql = readFileSync(migrationPath, "utf8");
  const expectedChecksum = createHash("sha256").update(migrationSql).digest("hex");
  const migrationNames = migrationNamesOnDisk();
  if (!migrationNames.includes(EXPECTED_PRODUCTION_MIGRATION)) {
    throw new Error("The expected migration directory is not present in the committed migration chain.");
  }

  let prisma = new PrismaClient();
  try {
    const initial = await readMigrationState(prisma);
    const existingRecord = initial.historyRows.find(row => row.migration_name === EXPECTED_PRODUCTION_MIGRATION);
    const alreadyApplied = Boolean(existingRecord?.finished_at && !existingRecord?.rolled_back_at);

    if (alreadyApplied) {
      if (existingRecord.checksum !== expectedChecksum) {
        throw new Error("The applied production migration checksum differs from the committed migration file.");
      }
      const pending = getPendingMigrationNames(migrationNames, initial.historyRows);
      if (pending.length) {
        throw new Error("The expected migration is already applied, but other migrations remain pending: " + pending.join(", "));
      }
      if (!initial.tableExists) throw new Error("Migration history says the expected migration is applied, but its table is missing.");
      console.log("The expected production migration is already applied with the matching checksum. No changes made.");
      runPrisma(["migrate", "status", "--schema", "prisma/schema.prisma"]);
      return;
    }

    const pending = getPendingMigrationNames(migrationNames, initial.historyRows);
    if (pending.length !== 1 || pending[0] !== EXPECTED_PRODUCTION_MIGRATION) {
      throw new Error(
        "Refusing to apply a broader migration chain. Expected only " +
        EXPECTED_PRODUCTION_MIGRATION + " to be pending; found: " + (pending.join(", ") || "none"),
      );
    }
    if (initial.tableExists) {
      throw new Error("The operational-scope table already exists without a successful Prisma migration record; investigate schema drift before proceeding.");
    }
  } finally {
    await prisma.$disconnect();
  }

  runPrisma(["migrate", "deploy", "--schema", "prisma/schema.prisma"]);

  prisma = new PrismaClient();
  try {
    const final = await readMigrationState(prisma);
    const applied = final.historyRows.find(row => row.migration_name === EXPECTED_PRODUCTION_MIGRATION);
    if (!applied?.finished_at || applied.rolled_back_at || applied.checksum !== expectedChecksum) {
      throw new Error("Prisma did not record the expected migration as successfully applied with the committed checksum.");
    }
    if (!final.tableExists) throw new Error("The migration completed but the operational-scope table is missing.");
    const countRows = await prisma.$queryRaw`SELECT COUNT(*)::int AS row_count FROM "administrative_boundary_operational_scopes"`;
    if (countRows[0]?.row_count !== 0) {
      throw new Error("The schema migration unexpectedly created operational-scope data; stop and investigate.");
    }
    const pendingAfter = getPendingMigrationNames(migrationNamesOnDisk(), final.historyRows);
    if (pendingAfter.length) {
      throw new Error("Unexpected pending migrations remain after deployment: " + pendingAfter.join(", "));
    }
    console.log("Verified: expected migration applied, checksum matches, table exists, table is empty, and no migrations remain pending.");
  } finally {
    await prisma.$disconnect();
  }
  runPrisma(["migrate", "status", "--schema", "prisma/schema.prisma"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
