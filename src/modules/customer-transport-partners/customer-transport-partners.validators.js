import { z } from "zod";

const coordinate = z.number().finite();
const httpsUrl = z.string().url().max(2048).refine(value => value.startsWith("https://"), "Public profile URLs must use HTTPS.");
const packageInput = z.object({
  packageCategory: z.string().trim().min(2).max(80),
  weightGrams: z.number().int().positive().max(100000000),
  lengthMm: z.number().int().positive().max(1000000).optional(),
  widthMm: z.number().int().positive().max(1000000).optional(),
  heightMm: z.number().int().positive().max(1000000).optional(),
}).strict().refine(value => {
  const dimensions = [value.lengthMm, value.widthMm, value.heightMm];
  return dimensions.every(item => item === undefined) || dimensions.every(item => item !== undefined);
}, { message: "Provide all three dimensions or leave all three blank." });

export const directoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();

export const comparePricesSchema = z.object({
  pickup: z.object({ latitude: coordinate.min(-90).max(90), longitude: coordinate.min(-180).max(180) }).strict(),
  destination: z.object({ latitude: coordinate.min(-90).max(90), longitude: coordinate.min(-180).max(180) }).strict(),
  pickupStateId: z.string().trim().min(1).max(128).optional(),
  pickupLgaId: z.string().trim().min(1).max(128).optional(),
  destinationStateId: z.string().trim().min(1).max(128).optional(),
  destinationLgaId: z.string().trim().min(1).max(128).optional(),
  packages: z.array(packageInput).min(1).max(10),
  currency: z.string().regex(/^[A-Z]{3}$/).default("NGN"),
}).strict().superRefine((value, context) => {
  const fields = [
    "pickupStateId",
    "pickupLgaId",
    "destinationStateId",
    "destinationLgaId",
  ];
  const supplied = fields.filter(field => value[field] !== undefined);
  if (supplied.length === 0 || supplied.length === fields.length) return;
  for (const field of fields) {
    if (value[field] === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field],
        message: "All four canonical endpoint State/LGA IDs must be supplied together.",
      });
    }
  }
});

export const publicProfileInputSchema = z.object({
  displayName: z.string().trim().min(2).max(160),
  description: z.string().trim().min(20).max(1200),
  logoUrl: httpsUrl.nullable().optional(),
  websiteUrl: httpsUrl.nullable().optional(),
  consent: z.literal(true),
}).strict();

export const publicProfileReviewSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().min(5).max(1000),
}).strict();
