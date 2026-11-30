import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/nigeria-boundary-diagnostics.yml", import.meta.url), "utf8");
const runner = await readFile(new URL("../scripts/run-nigeria-boundary-diagnostics.js", import.meta.url), "utf8");

test("manual diagnostics workflow is restricted to the isolated snapshot endpoint", () => {
  assert.match(runner, /ep-cool-cell-be7b2l0v\.c-9\.us-east-2\.aws\.neon\.tech/);
  assert.match(runner, /ep-cool-cell-be7b2l0v-pooler\.c-9\.us-east-2\.aws\.neon\.tech/);
  assert.doesNotMatch(runner, /ep-spring-cherry-bed8sm3w/);
  assert.match(runner, /session\.database_name !== "neondb"/);
  assert.match(runner, /session\.transaction_read_only !== "on"/);
  assert.match(runner, /nigeria_boundary_diagnostics_ro/);
});

test("diagnostic workflow validates on PRs and never requests approval", () => {
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(runner, /attest-nigeria-boundary-dataset\.js", \[\]/);
  assert.doesNotMatch(runner, /attest-nigeria-boundary-dataset\.js", \[[^\]]*--approve/);
  assert.match(runner, /executionMode: "READ_ONLY_DIAGNOSTICS_ONLY"/);
});
