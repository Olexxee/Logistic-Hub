import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("the controlled provisional crosswalk import script parses without executing", () => {
  const result = spawnSync(process.execPath, [
    "--check",
    "scripts/apply-nigeria-provisional-osun-launch-mapping.js",
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
