import test from "node:test";
import assert from "node:assert/strict";
import {
  NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  NIGERIA_CANONICAL_SNAPSHOT_KEY,
  verifyNigeriaCanonicalSnapshotContract,
} from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

test("canonical snapshot contract keeps the version key separate from its digest", () => {
  const result = verifyNigeriaCanonicalSnapshotContract({
    canonicalStates: [{ id: "state-1" }],
    digestSnapshot: () => NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  });
  assert.deepEqual(result, {
    key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  });
  assert.equal(result.key, NIGERIA_CANONICAL_SNAPSHOT_KEY);
  assert.notEqual(result.key, result.digest);
});

test("canonical snapshot contract rejects drift instead of silently adopting a new digest", () => {
  assert.throws(() => verifyNigeriaCanonicalSnapshotContract({
    canonicalStates: [{ id: "state-1" }],
    digestSnapshot: () => "0".repeat(64),
  }), error => error.code === "CANONICAL_SNAPSHOT_CHANGED" && error.statusCode === 409);
});
