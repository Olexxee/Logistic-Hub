import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const schemaUrl = new URL("../prisma/schema.prisma", import.meta.url);
const migrationUrl = new URL("../prisma/migrations/20261212090000_geo_multi_01_service_zone_lga_scope/migration.sql", import.meta.url);

test("multi-LGA scope preserves explicit State-wide and selected-LGA semantics", async () => {
  const schema = await readFile(schemaUrl, "utf8");
  assert.match(schema, /enum ServiceZoneCoverageScope\s*\{\s*STATE_WIDE\s+SELECTED_LGAS\s*\}/);
  assert.match(schema, /coverageScope\s+ServiceZoneCoverageScope\s+@default\(STATE_WIDE\)/);
  assert.match(schema, /lgaId\s+String\?/);
  assert.match(schema, /model ServiceZoneLga\s*\{/);
  assert.match(schema, /@@id\(\[serviceZoneId, lgaId\]\)/);
  assert.match(schema, /references: \[id, stateId\], onDelete: Restrict/);
});

test("migration backfills legacy single-LGA associations without rewriting zones", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /WHEN "lgaId" IS NULL THEN 'STATE_WIDE'/);
  assert.match(sql, /ELSE 'SELECTED_LGAS'/);
  assert.match(sql, /INSERT INTO "service_zone_lgas"/);
  assert.match(sql, /SELECT "id", "lgaId", "stateId"\s+FROM "service_zones"\s+WHERE "lgaId" IS NOT NULL/);
  assert.match(sql, /FOREIGN KEY \("lgaId", "stateId"\)\s+REFERENCES "lgas" \("id", "stateId"\)/);
  assert.doesNotMatch(sql, /UPDATE "service_zones"\s+SET\s+"lgaId"/);
  assert.doesNotMatch(sql, /UPDATE "service_zones"\s+SET\s+"boundaryGeoJson"/);
  assert.doesNotMatch(sql, /DROP COLUMN|DELETE FROM "service_zones"|TRUNCATE/i);
});
