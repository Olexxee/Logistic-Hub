import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const REPORT_DIR = resolve(process.cwd(), "artifacts", "nigeria-boundary-diagnostics");
const REQUIRED_ROLE = "nigeria_boundary_diagnostics_ro";
// Pin this workflow to the isolated Neon diagnostics branch. The role name
// alone cannot distinguish a snapshot from production.
const REQUIRED_DATABASE_HOSTS = new Set([
  "ep-cool-cell-be7b2l0v.c-9.us-east-2.aws.neon.tech",
  "ep-cool-cell-be7b2l0v-pooler.c-9.us-east-2.aws.neon.tech",
]);
const prisma = new PrismaClient();

const checks = [
  ["integrity", "scripts/verify-nigeria-boundary-integrity.js", []],
  ["topology", "scripts/verify-nigeria-boundary-topology.js", ["--json"]],
  ["hierarchy", "scripts/verify-nigeria-boundary-hierarchy.js", ["--json"]],
  ["identity-mapping", "scripts/verify-nigeria-boundary-identity-mapping.js", ["--json"]],
  ["coverage", "scripts/verify-nigeria-boundary-coverage.js", ["--json"]],
  // Deliberately omit --approve and every reviewer/digest argument.
  ["attestation-readiness", "scripts/attest-nigeria-boundary-dataset.js", []],
];

async function assertReadOnlyDatabase() {
  let databaseUrl;
  try {
    databaseUrl = new URL(process.env.DATABASE_URL);
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection URL.");
  }
  if (!REQUIRED_DATABASE_HOSTS.has(databaseUrl.hostname)) {
    throw new Error(`Refusing Neon endpoint "${databaseUrl.hostname}". Expected the isolated diagnostics branch endpoint.`);
  }

  const [session] = await prisma.$queryRaw`
    SELECT
      current_user AS role_name,
      current_database() AS database_name,
      current_setting('transaction_read_only') AS transaction_read_only,
      role.rolsuper AS is_superuser,
      role.rolcreatedb AS can_create_database,
      role.rolcreaterole AS can_create_roles,
      role.rolreplication AS can_replicate,
      role.rolbypassrls AS bypasses_rls
    FROM pg_roles AS role
    WHERE role.rolname = current_user
  `;

  if (!session) throw new Error("Unable to identify the connected database role.");
  if (session.database_name !== "neondb") throw new Error(`Refusing database "${session.database_name}". Required: "neondb".`);
  if (session.role_name !== REQUIRED_ROLE) {
    throw new Error(`Refusing database role "${session.role_name}". Required: "${REQUIRED_ROLE}".`);
  }
  if (session.transaction_read_only !== "on") {
    throw new Error("Database session is not transaction_read_only=on.");
  }
  if (session.is_superuser || session.can_create_database || session.can_create_roles ||
      session.can_replicate || session.bypasses_rls) {
    throw new Error("Connected diagnostics role has elevated PostgreSQL privileges.");
  }

  const memberships = await prisma.$queryRaw`
    SELECT role.rolname, role.rolsuper, role.rolcreatedb, role.rolcreaterole,
           role.rolreplication, role.rolbypassrls
    FROM pg_roles AS role
    WHERE pg_has_role(current_user, role.oid, 'MEMBER')
      AND (role.rolsuper OR role.rolcreatedb OR role.rolcreaterole OR
           role.rolreplication OR role.rolbypassrls)
  `;
  if (memberships.length) {
    throw new Error("Connected role inherits an elevated PostgreSQL role.");
  }

  const writableRelations = await prisma.$queryRaw`
    SELECT namespace.nspname, relation.relname
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (
        has_table_privilege(current_user, relation.oid, 'INSERT') OR
        has_table_privilege(current_user, relation.oid, 'UPDATE') OR
        has_table_privilege(current_user, relation.oid, 'DELETE') OR
        has_table_privilege(current_user, relation.oid, 'TRUNCATE') OR
        has_table_privilege(current_user, relation.oid, 'REFERENCES') OR
        has_table_privilege(current_user, relation.oid, 'TRIGGER')
      )
  `;
  if (writableRelations.length) {
    throw new Error(`Diagnostics role has write-capable privileges on public relations: ${writableRelations.map(row => row.relname).join(", ")}`);
  }

  const writableSequences = await prisma.$queryRaw`
    SELECT sequence.relname
    FROM pg_class AS sequence
    JOIN pg_namespace AS namespace ON namespace.oid = sequence.relnamespace
    WHERE namespace.nspname = 'public'
      AND sequence.relkind = 'S'
      AND (
        has_sequence_privilege(current_user, sequence.oid, 'USAGE') OR
        has_sequence_privilege(current_user, sequence.oid, 'UPDATE')
      )
  `;
  if (writableSequences.length) {
    throw new Error(`Diagnostics role has sequence write privileges: ${writableSequences.map(row => row.relname).join(", ")}`);
  }

  const schemaCreate = await prisma.$queryRaw`
    SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public
  `;
  if (schemaCreate[0]?.can_create_in_public) {
    throw new Error("Diagnostics role can create objects in the public schema.");
  }

  return {
    role: session.role_name,
    database: session.database_name,
    transactionReadOnly: session.transaction_read_only,
    elevatedMemberships: 0,
    writablePublicRelations: 0,
    writablePublicSequences: 0,
    publicSchemaCreate: false,
  };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await mkdir(REPORT_DIR, { recursive: true });

  const databaseSafety = await assertReadOnlyDatabase();
  await prisma.$disconnect();

  const results = [];
  for (const [name, script, args] of checks) {
    const startedAt = new Date().toISOString();
    const child = spawnSync(process.execPath, [script, ...args], {
      cwd: process.cwd(),
      env: process.env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 15 * 60 * 1000,
    });

    let parsedReport = null;
    let parseError = null;
    const stdout = child.stdout ?? "";
    if (stdout.trim()) {
      try {
        parsedReport = JSON.parse(stdout);
      } catch (error) {
        parseError = error.message;
      }
    }

    const result = {
      name,
      script,
      startedAt,
      completedAt: new Date().toISOString(),
      exitCode: child.status,
      signal: child.signal ?? null,
      error: child.error?.message ?? null,
      parseError,
      stderr: (child.stderr ?? "").slice(0, 20000),
      report: parsedReport,
      stdout: parsedReport ? undefined : stdout.slice(0, 20000),
    };
    results.push(result);
    await writeFile(resolve(REPORT_DIR, `${name}.json`), JSON.stringify(result, null, 2));
    console.log(`[${name}] exit=${child.status ?? "null"}${child.error ? ` error=${child.error.message}` : ""}`);
  }

  const summary = {
    reportType: "NIGERIA_BOUNDARY_DIAGNOSTICS_RUN",
    generatedAt: new Date().toISOString(),
    repository: process.env.GITHUB_REPOSITORY ?? null,
    commit: process.env.GITHUB_SHA ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    databaseSafety,
    executionMode: "READ_ONLY_DIAGNOSTICS_ONLY",
    approvalOrAttestationPerformed: false,
    mappingReviewPerformed: false,
    importOrSeedPerformed: false,
    serviceZoneActivationPerformed: false,
    deploymentPerformed: false,
    checks: results.map(({ name, script, exitCode, signal, error, parseError, report }) => ({
      name, script, exitCode, signal, error, parseError,
      outcome: report?.outcome ?? null,
      counts: report?.counts ?? null,
      findingCount: Array.isArray(report?.findings) ? report.findings.length : null,
    })),
  };
  await writeFile(resolve(REPORT_DIR, "summary.json"), JSON.stringify(summary, null, 2));
  if (results.some(result => result.exitCode !== 0 || result.error || result.parseError)) {
    process.exitCode = 1;
  }
}

main()
  .catch(async error => {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
