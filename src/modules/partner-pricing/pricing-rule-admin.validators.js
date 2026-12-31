import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const minor = z.string().regex(/^(0|[1-9][0-9]{0,14})$/, "Enter a non-negative integer amount in minor units (kobo).");
const dates = {
  effectiveFrom: z.coerce.date(),
  effectiveUntil: z.coerce.date().optional(),
  reason: z.string().trim().min(5).max(1000),
};
export const pricingRuleListQuerySchema = z.object({
  serviceType: z.literal("PARCEL_DELIVERY").default("PARCEL_DELIVERY"),
  serviceZoneId: id.optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ALL"]).default("ALL"),
}).strict();

export const pricingRuleDraftSchema = z.object({
  serviceZoneId: id.nullable().optional(),
  currency: z.literal("NGN").default("NGN"),
  fixedConnectionFeeMinor: minor,
  ...dates,
}).strict().superRefine((value, ctx) => {
  if (value.effectiveUntil && value.effectiveUntil <= value.effectiveFrom) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["effectiveUntil"], message: "effectiveUntil must be later than effectiveFrom." });
  }
});

export const pricingRulePublishSchema = z.object({ reason: dates.reason }).strict();
export const pricingRuleIdSchema = id;

export const pricingRuleDraftUpdateSchema = z.object({
  fixedConnectionFeeMinor: minor,
  effectiveFrom: z.coerce.date(),
  effectiveUntil: z.coerce.date().optional(),
  reason: z.string().trim().min(5).max(1000),
}).strict().superRefine((value, ctx) => {
  if (value.effectiveUntil && value.effectiveUntil <= value.effectiveFrom) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["effectiveUntil"], message: "effectiveUntil must be later than effectiveFrom." });
  }
});
