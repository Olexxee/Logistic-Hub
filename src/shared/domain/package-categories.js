/**
 * Canonical contents categories accepted for new parcel requests and parcel
 * pricing configuration. Keep handling requirements (for example, fragile)
 * separate from the contents taxonomy.
 *
 * Deliberately a string registry rather than a Prisma enum: legacy records
 * and immutable pricing snapshots may contain older values.
 */
export const PACKAGE_CATEGORY_IDS = Object.freeze([
  "documents",
  "clothing",
  "electronics",
  "other",
]);

export const PACKAGE_CATEGORY_LABELS = Object.freeze({
  documents: "Documents",
  clothing: "Clothing",
  electronics: "Electronics",
  other: "Other",
});

const supportedPackageCategories = new Set(PACKAGE_CATEGORY_IDS);

export function isSupportedPackageCategory(value) {
  return typeof value === "string" && supportedPackageCategories.has(value.trim());
}
