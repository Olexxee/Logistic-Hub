import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = new URL("../scripts/apply-nigeria-pending-crosswalk.js", import.meta.url);
const source = await readFile(scriptPath, "utf8");

test("pending crosswalk importer parses as valid Node ESM", () => {
  const result = spawnSync(
    process.execPath,
    ["--check", fileURLToPath(scriptPath)],
    { encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
});


test("import actor validation uses only roles defined by the Prisma UserRole enum", () => {
  assert.match(source, /where: \{ id: actorUserId, role: "ADMIN", status: "ACTIVE" \}/);
  assert.doesNotMatch(source, /PLATFORM_OWNER/);
  assert.match(source, /mapping actor must be an active ADMIN user/i);
});

test("pending crosswalk importer cannot enable an operational scope", () => {
  assert.match(source, /reviewStatus: "PENDING"/);
  assert.match(source, /operationalUseAllowed: false/);
  assert.match(source, /approvalEligible: false/);
  assert.match(source, /operationalScopeEnabled: false/);
  assert.match(source, /manifest.controls\?\.allMappingsPending !== true/);
  assert.match(source, /importedSourceVersion !== EXPECTED_SOURCE_VERSION/);
  assert.match(source, /existing\?\.evidence\?\.operationalUseAllowed === false/);
  assert.match(source, /!dataset\.manifest\?\.provisionalOperational/);
  assert.doesNotMatch(source, /OPERATIONAL_FEATURES|OPERATIONAL_SCOPE|provisionalOperationalScope|provisionalOperational:/);
  assert.doesNotMatch(source, /serviceZone\.(create|update|upsert)|serviceAvailability\.(create|update|upsert)/);
});

test("importer refuses partial mappings and rechecks for concurrent inserts", () => {
  assert.match(source, /partial, reviewed or conflicting mapping rows/);
  assert.match(source, /Mapping rows appeared after dry-run/);
  assert.match(source, /isolationLevel: "Serializable"/);
});

test("package command and GEO-11 runbook stay aligned", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const runbook = await readFile(new URL("../docs/geo-11-pending-nigeria-crosswalk-import.md", import.meta.url), "utf8");
  assert.equal(packageJson.scripts["db:apply:nigeria-pending-crosswalk"], "node scripts/apply-nigeria-pending-crosswalk.js");
  assert.match(runbook, /db:apply:nigeria-pending-crosswalk/);
  assert.match(runbook, /before enabling the Osun operational scope/);
});
