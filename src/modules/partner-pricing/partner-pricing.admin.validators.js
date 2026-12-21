import { z } from "zod";
import { isSupportedPackageCategory } from "../../shared/domain/package-categories.js";
const id = z.string().trim().min(1).max(128);
export const partnerIdSchema = id;
export const partnerListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "CLOSED"]).optional(),
  verificationStatus: z.enum(["NOT_SUBMITTED", "PENDING", "VERIFIED", "REJECTED", "EXPIRED"]).optional(),
}).strict();
export const partnerProfileUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(160).optional(),
  legalName: z.string().trim().max(200).nullable().optional(),
  contactName: z.string().trim().max(160).nullable().optional(),
  contactEmail: z.string().trim().email().max(254).nullable().optional(),
  contactPhone: z.string().trim().min(7).max(32).nullable().optional(),
  reason: z.string().trim().min(5).max(1000),
}).strict().refine(value => Object.keys(value).some(key => key !== "reason"), {
  message: "At least one partner profile field must be supplied.",
});
export const partnerInputSchema = z.object({
  displayName: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).optional(),
  contactName: z.string().trim().max(160).optional(),
  contactEmail: z.string().trim().email().max(254).optional(),
  contactPhone: z.string().trim().min(7).max(32).optional(),
}).strict();
export const beneficiaryIdentityRevisionInputSchema = z.object({
  beneficiaryType: z.enum(["REGISTERED_ENTITY", "INDIVIDUAL"]),
  legalName: z.string().trim().min(2).max(200),
  registrationType: z.string().trim().min(2).max(40).optional(),
  registrationReference: z.string().trim().min(2).max(100).optional(),
  verificationEvidenceReference: z.string().trim().min(3).max(200),
  reason: z.string().trim().min(5).max(1000),
}).strict().refine(value => value.beneficiaryType !== "REGISTERED_ENTITY" ||
  (Boolean(value.registrationType) && Boolean(value.registrationReference)), {
  message: "Registered entities require a registration type and registration reference.",
  path: ["registrationReference"],
});
export const partnerStatusInputSchema = z.object({
  status: z.enum(["PENDING", "ACTIVE", "SUSPENDED", "CLOSED"]),
  verificationStatus: z.enum(["NOT_SUBMITTED", "PENDING", "VERIFIED", "REJECTED", "EXPIRED"]).optional(),
  reason: z.string().trim().min(5).max(1000),
}).strict();
export const agreementInputSchema = z.object({
  reference: z.string().trim().min(2).max(100),
  currency: z.string().trim().length(3).default("NGN"),
  effectiveFrom: z.coerce.date().default(() => new Date()),
  effectiveUntil: z.coerce.date().optional(),
  volumeCommitment: z.record(z.string(), z.unknown()).optional(),
  serviceStandards: z.record(z.string(), z.unknown()).optional(),
  custodyClaimsTerms: z.record(z.string(), z.unknown()).optional(),
}).strict().refine(v => !v.effectiveUntil || v.effectiveUntil > v.effectiveFrom, {
  message: "effectiveUntil must be later than effectiveFrom.", path: ["effectiveUntil"],
});
export const agreementStatusInputSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "EXPIRED", "TERMINATED"]),
  reason: z.string().trim().min(5).max(1000),
}).strict();
export const agreementActivationInputSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();
export const rateCardPublishInputSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();
export const agreementListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED", "EXPIRED", "TERMINATED"]).optional(),
}).strict();
export const rateCardListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["DRAFT", "ACTIVE", "RETIRED"]).optional(),
}).strict();
export const rateCardInputSchema = z.object({
  currency: z.string().trim().length(3).default("NGN"),
  effectiveFrom: z.coerce.date().default(() => new Date()),
  effectiveUntil: z.coerce.date().optional(),
}).strict().refine(v => !v.effectiveUntil || v.effectiveUntil > v.effectiveFrom, {
  message: "effectiveUntil must be later than effectiveFrom.", path: ["effectiveUntil"],
});
export const partnerRateInputSchema = z.object({
  originServiceZoneId: id.optional(),
  destinationServiceZoneId: id.optional(),
  geographicCorridorId: id.optional(),
  serviceType: z.enum(["PARCEL_DELIVERY", "PASSENGER_RIDE", "HUB_POINT", "BUSINESS_LOGISTICS"]).default("PARCEL_DELIVERY"),
  parcelCategory: z.string().trim().min(2).max(80),
  minWeightGrams: z.number().int().min(0).max(100000000).default(0),
  maxWeightGrams: z.number().int().min(1).max(100000000).optional(),
  maxLengthMm: z.number().int().min(1).max(1000000).optional(),
  maxWidthMm: z.number().int().min(1).max(1000000).optional(),
  maxHeightMm: z.number().int().min(1).max(1000000).optional(),
  transportChargeMinor: z.string().regex(/^[1-9][0-9]{0,14}$/),
  estimatedTransitMinutes: z.number().int().min(1).max(1000000).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.serviceType === "PARCEL_DELIVERY" && !isSupportedPackageCategory(value.parcelCategory)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["parcelCategory"],
      message: "Select a supported parcel category.",
    });
  }
  const hasZoneOrigin = Boolean(value.originServiceZoneId);
  const hasZoneDestination = Boolean(value.destinationServiceZoneId);
  const hasCorridor = Boolean(value.geographicCorridorId);
  const hasLegacyPair = hasZoneOrigin && hasZoneDestination;
  if (hasCorridor ? (hasZoneOrigin || hasZoneDestination) : !hasLegacyPair) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["geographicCorridorId"],
      message: "Provide either a canonical geographicCorridorId or both legacy service-zone endpoints, never a mixed or partial locator.",
    });
  }
  if (hasCorridor && value.serviceType !== "PARCEL_DELIVERY") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["serviceType"],
      message: "Canonical PartnerRate corridors support PARCEL_DELIVERY only.",
    });
  }
  if (value.maxWeightGrams !== undefined && value.maxWeightGrams < value.minWeightGrams) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["maxWeightGrams"],
      message: "maxWeightGrams must be greater than or equal to minWeightGrams.",
    });
  }
});
