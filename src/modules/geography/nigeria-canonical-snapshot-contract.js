export const NIGERIA_CANONICAL_SNAPSHOT_KEY = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
export const NIGERIA_CANONICAL_SNAPSHOT_DIGEST = "4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1";

export function verifyNigeriaCanonicalSnapshotContract({ canonicalStates, digestSnapshot }) {
  if (!Array.isArray(canonicalStates) || typeof digestSnapshot !== "function") {
    throw new TypeError("Canonical States and a snapshot digest function are required.");
  }
  const digest = digestSnapshot({ canonicalStates });
  if (digest !== NIGERIA_CANONICAL_SNAPSHOT_DIGEST) {
    throw Object.assign(
      new Error("The current canonical State/LGA snapshot differs from the reviewed 2026.06 snapshot."),
      { statusCode: 409, code: "CANONICAL_SNAPSHOT_CHANGED" },
    );
  }
  return { key: NIGERIA_CANONICAL_SNAPSHOT_KEY, digest };
}
