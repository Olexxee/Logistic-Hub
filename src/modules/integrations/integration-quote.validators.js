import { z } from "zod";
import { PACKAGE_CATEGORY_IDS } from "../../shared/domain/package-categories.js";

const id = z.string().trim().min(1).max(128);
const coordinates = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

const packageSchema = z.object({
  externalPackageRef: z.string().trim().min(1).max(100).optional(),
  packageCategory: z.enum(PACKAGE_CATEGORY_IDS),
  description: z.string().trim().max(500).optional(),
  weightGrams: z.number().int().positive().max(100_000_000).optional(),
  lengthMm: z.number().int().positive().max(1_000_000).optional(),
  widthMm: z.number().int().positive().max(1_000_000).optional(),
  heightMm: z.number().int().positive().max(1_000_000).optional(),
  declaredValueMinor: z.string().regex(/^(0|[1-9][0-9]{0,14})$/).optional(),
}).strict();

export const integrationQuoteCreateSchema = z.object({
  billingAgreementReference: z.string().trim().min(2).max(80),
  externalReference: z.string().trim().min(1).max(128),
  pickupServiceZoneId: id.optional(),
  destinationServiceZoneId: id.optional(),
  pickupStateId: id.optional(),
  pickupLgaId: id.optional(),
  destinationStateId: id.optional(),
  destinationLgaId: id.optional(),
  pickupAddress: z.string().trim().min(3).max(500),
  pickup: coordinates,
  destinationAddress: z.string().trim().min(3).max(500),
  destination: coordinates,
  recipientName: z.string().trim().min(1).max(160),
  recipientPhone: z.string().trim().min(7).max(32),
  packages: z.array(packageSchema).min(1).max(50),
  expiresInMinutes: z.number().int().min(5).max(1440).default(60),
}).strict().superRefine((input, ctx) => {
  const refs = input.packages.map(pkg => pkg.externalPackageRef).filter(Boolean);
  if (new Set(refs).size !== refs.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["packages"], message: "externalPackageRef values must be unique within the consignment." });
  }
  const geographyFields = ["pickupStateId", "pickupLgaId", "destinationStateId", "destinationLgaId"];
  const geographyCount = geographyFields.filter(field => typeof input[field] === "string" && input[field].trim()).length;
  if (geographyCount !== 0 && geographyCount !== geographyFields.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pickupStateId"],
      message: "Canonical geography must include pickup State/LGA and destination State/LGA IDs together, or omit all four for legacy coordinate-based resolution.",
    });
  }
  if (geographyCount === geographyFields.length && input.pickupLgaId === input.destinationLgaId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destinationLgaId"], message: "Pickup and destination LGAs must differ." });
  }
});

export const integrationQuoteParamsSchema = z.object({ quoteSessionId: id }).strict();
export const integrationQuoteOptionParamsSchema = z.object({ quoteSessionId: id, optionId: id }).strict();
