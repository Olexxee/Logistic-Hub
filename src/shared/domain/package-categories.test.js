import test from "node:test";
import assert from "node:assert/strict";
import {
  isSupportedPackageCategory,
  packageCategoryLookupValues,
  resolveStoredPackageCategory,
} from "./package-categories.js";

test("new parcel input accepts only canonical registry identifiers", () => {
  assert.equal(isSupportedPackageCategory("documents"), true);
  assert.equal(isSupportedPackageCategory("other"), true);
  assert.equal(isSupportedPackageCategory("DOCUMENT"), false);
  assert.equal(isSupportedPackageCategory("GENERAL"), false);
  assert.equal(isSupportedPackageCategory("food"), false);
});

test("stored legacy categories resolve to canonical categories for assessment", () => {
  assert.equal(resolveStoredPackageCategory("DOCUMENT"), "documents");
  assert.equal(resolveStoredPackageCategory("DOCUMENTS"), "documents");
  assert.equal(resolveStoredPackageCategory("CLOTHING"), "clothing");
  assert.equal(resolveStoredPackageCategory("ELECTRONICS"), "electronics");
  assert.equal(resolveStoredPackageCategory("GENERAL"), "other");
  assert.equal(resolveStoredPackageCategory("fragile"), null);
  assert.equal(resolveStoredPackageCategory("food"), null);
});

test("assessment lookup includes canonical and known legacy database values", () => {
  assert.deepEqual(
    packageCategoryLookupValues(["documents", "GENERAL", "documents"]),
    ["documents", "DOCUMENT", "DOCUMENTS", "other", "OTHER", "GENERAL"],
  );
});
