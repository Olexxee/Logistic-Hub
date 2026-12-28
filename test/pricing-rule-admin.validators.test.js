import test from "node:test";
import assert from "node:assert/strict";
import { pricingRuleDraftSchema, pricingRuleDraftUpdateSchema, pricingRuleListQuerySchema, pricingRulePublishSchema } from "../src/modules/partner-pricing/pricing-rule-admin.validators.js";

test("connection-fee draft accepts positive kobo strings and rejects floating point values", () => {
  const valid = pricingRuleDraftSchema.safeParse({
    serviceZoneId: null, currency: "NGN", fixedConnectionFeeMinor: "1250",
    effectiveFrom: "2026-12-29T00:00:00.000Z", reason: "Commercial fee draft",
  });
  assert.equal(valid.success, true);
  assert.equal(pricingRuleDraftSchema.safeParse({ currency: "NGN", fixedConnectionFeeMinor: "0", effectiveFrom: "2026-12-29T00:00:00.000Z", reason: "Explicitly free route" }).success, true);
  const invalid = pricingRuleDraftSchema.safeParse({
    currency: "NGN", fixedConnectionFeeMinor: "12.50",
    effectiveFrom: "2026-12-29T00:00:00.000Z", reason: "Commercial fee draft",
  });
  assert.equal(invalid.success, false);
});

test("connection-fee draft rejects inverted effective windows", () => {
  const result = pricingRuleDraftSchema.safeParse({
    currency: "NGN", fixedConnectionFeeMinor: "1250",
    effectiveFrom: "2026-12-30T00:00:00.000Z",
    effectiveUntil: "2026-12-29T00:00:00.000Z",
    reason: "Commercial fee draft",
  });
  assert.equal(result.success, false);
});

test("pricing rule list only accepts Parcel Delivery scopes and known statuses", () => {
  assert.equal(pricingRuleListQuerySchema.safeParse({ status: "ACTIVE" }).success, true);
  assert.equal(pricingRuleListQuerySchema.safeParse({ serviceType: "PASSENGER_RIDE" }).success, false);
  assert.equal(pricingRuleListQuerySchema.safeParse({ status: "PUBLISHED" }).success, false);
});

test("publishing requires a reason", () => {
  assert.equal(pricingRulePublishSchema.safeParse({ reason: "Approved fee" }).success, true);
  assert.equal(pricingRulePublishSchema.safeParse({}).success, false);
});

test("draft update schema validates editable fields without allowing scope or currency changes", () => {
  const valid = pricingRuleDraftUpdateSchema.safeParse({
    fixedConnectionFeeMinor: "1500", effectiveFrom: "2026-12-30T00:00:00.000Z", reason: "Correct draft amount",
  });
  assert.equal(valid.success, true);
  const invalid = pricingRuleDraftUpdateSchema.safeParse({
    serviceZoneId: "another-zone", fixedConnectionFeeMinor: "1500",
    effectiveFrom: "2026-12-30T00:00:00.000Z", reason: "Change scope",
  });
  assert.equal(invalid.success, false);
});
