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

// Legacy values are accepted only when assessing already-persisted bookings
// and immutable snapshots. New request/configuration validators must continue
// to use isSupportedPackageCategory so unsupported values cannot be created.
const legacyPackageCategoryAliases = Object.freeze({
  documents: Object.freeze(["DOCUMENT", "DOCUMENTS"]),
  clothing: Object.freeze(["CLOTHING"]),
  electronics: Object.freeze(["ELECTRONICS"]),
  other: Object.freeze(["OTHER", "GENERAL"]),
});
const legacyPackageCategoryLookup = new Map(
  Object.entries(legacyPackageCategoryAliases).flatMap(([canonical, aliases]) =>
    aliases.map(alias => [alias, canonical])),
);

export function isSupportedPackageCategory(value) {
  return typeof value === "string" && supportedPackageCategories.has(value.trim());
}

/** Resolve canonical or known legacy stored values without widening new input validation. */
export function resolveStoredPackageCategory(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (supportedPackageCategories.has(trimmed)) return trimmed;
  return legacyPackageCategoryLookup.get(trimmed.toUpperCase()) ?? null;
}

/** Include known legacy DB values when querying rules created before the registry. */
export function packageCategoryLookupValues(values) {
  const canonical = [...new Set(values.map(resolveStoredPackageCategory).filter(Boolean))];
  return [...new Set(canonical.flatMap(category => [
    category,
    ...(legacyPackageCategoryAliases[category] ?? []),
  ]))];
}
