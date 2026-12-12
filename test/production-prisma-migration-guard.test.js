import test from "node:test";
import assert from "node:assert/strict";
import { getPendingMigrationNames, EXPECTED_PRODUCTION_MIGRATION } from "../scripts/guarded-production-prisma-migrate.js";

test("identifies only migrations without a successful, non-rolled-back history row", () => {
  const pending = getPendingMigrationNames(
    ["migration-b", EXPECTED_PRODUCTION_MIGRATION, "migration-a"],
    [
      { migration_name: "migration-a", finished_at: new Date(), rolled_back_at: null },
      { migration_name: "migration-b", finished_at: new Date(), rolled_back_at: null },
    ],
  );
  assert.deepEqual(pending, [EXPECTED_PRODUCTION_MIGRATION]);
});

test("treats a rolled-back migration as pending", () => {
  const pending = getPendingMigrationNames(
    [EXPECTED_PRODUCTION_MIGRATION],
    [{ migration_name: EXPECTED_PRODUCTION_MIGRATION, finished_at: null, rolled_back_at: new Date() }],
  );
  assert.deepEqual(pending, [EXPECTED_PRODUCTION_MIGRATION]);
});

test("fails closed when migration history contains an unresolved failed migration", () => {
  assert.throws(
    () => getPendingMigrationNames(
      [EXPECTED_PRODUCTION_MIGRATION],
      [{ migration_name: "failed-migration", finished_at: null, rolled_back_at: null }],
    ),
    /unresolved failed migrations/,
  );
});

test("fails closed when production has a successful migration absent from the checkout", () => {
  assert.throws(
    () => getPendingMigrationNames(
      [EXPECTED_PRODUCTION_MIGRATION],
      [{ migration_name: "removed-migration", finished_at: new Date(), rolled_back_at: null }],
    ),
    /missing from this checkout/,
  );
});
