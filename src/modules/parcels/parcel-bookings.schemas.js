import { z } from "zod";
import { PACKAGE_CATEGORY_IDS } from "../../shared/domain/package-categories.js";

const coordinatesSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

const minorAmountSchema = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);
const packageSchema = z.object({
  externalPackageRef: z.string().trim().min(1).max(128).optional(),
  packageCategory: z.enum(PACKAGE_CATEGORY_IDS),
  description: z.string().trim().max(2000).optional(),
  weightGrams: z.number().int().positive().max(1_000_000).optional(),
  lengthMm: z.number().int().positive().max(100_000).optional(),
  widthMm: z.number().int().positive().max(100_000).optional(),
  heightMm: z.number().int().positive().max(100_000).optional(),
  declaredValueMinor: minorAmountSchema.optional(),
}).strict().superRefine((pkg, ctx) => {
  const dimensions = [pkg.lengthMm, pkg.widthMm, pkg.heightMm];
  const suppliedDimensions = dimensions.filter(value => value != null).length;
  if (suppliedDimensions !== 0 && suppliedDimensions !== 3) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide length, width and height together, or omit all three.",
      path: ["lengthMm"],
    });
  }
});

export const createParcelBookingSchema = z.object({
  senderHandoffMode: z.enum(["ADDRESS_PICKUP", "HUB_DROP_OFF"]).optional(),
  senderHubPointId: z.string().trim().min(1).max(128).optional(),
  recipientHandoffMode: z.enum(["DOORSTEP_DELIVERY", "HUB_COLLECTION"]).optional(),
  recipientHubPointId: z.string().trim().min(1).max(128).optional(),
  recipientIsSender: z.boolean().default(false),
  recipientEmail: z.string().trim().email().max(320).optional(),
  pickupServiceZoneId: z.string().trim().min(1).max(128).optional(),
  destinationServiceZoneId: z.string().trim().min(1).max(128).optional(),
  pickupStateId: z.string().trim().min(1).max(128).optional(),
  pickupLgaId: z.string().trim().min(1).max(128).optional(),
  destinationStateId: z.string().trim().min(1).max(128).optional(),
  destinationLgaId: z.string().trim().min(1).max(128).optional(),
  pickupAddress: z.string().trim().min(3).max(500),
  pickup: coordinatesSchema,
  pickupInstructions: z.string().trim().max(1000).optional(),
  destinationAddress: z.string().trim().min(3).max(500),
  destinationInstructions: z.string().trim().max(1000).optional(),
  destination: coordinatesSchema,
  recipientName: z.string().trim().min(1).max(160),
  recipientPhone: z.string().trim().min(7).max(32),
  parcelCategory: z.enum(PACKAGE_CATEGORY_IDS).optional(),
  parcelDescription: z.string().trim().max(2000).optional(),
  parcelSize: z.string().trim().min(1).max(80).optional(),
  weightGrams: z.number().int().positive().max(1_000_000).optional(),
  lengthMm: z.number().int().positive().max(100_000).optional(),
  widthMm: z.number().int().positive().max(100_000).optional(),
  heightMm: z.number().int().positive().max(100_000).optional(),
  declaredValueMinor: minorAmountSchema.optional(),
  packages: z.array(packageSchema).min(1).max(10).optional(),
  handlingInstructions: z.string().trim().max(1000).optional(),
}).strict().superRefine((booking, ctx) => {
  const hubDropOff = booking.senderHandoffMode === "HUB_DROP_OFF";
  if (hubDropOff !== Boolean(booking.senderHubPointId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "HUB_DROP_OFF requires exactly one senderHubPointId; ADDRESS_PICKUP forbids it.", path: ["senderHubPointId"] });
  }
  const hubCollection = booking.recipientHandoffMode === "HUB_COLLECTION";
  if (hubCollection !== Boolean(booking.recipientHubPointId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "HUB_COLLECTION requires exactly one recipientHubPointId; DOORSTEP_DELIVERY forbids it.", path: ["recipientHubPointId"] });
  }
  if (booking.recipientIsSender && booking.recipientEmail) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Do not supply recipientEmail when recipientIsSender is true; the verified sender email is resolved by the server.", path: ["recipientEmail"] });
  }
  if (hubCollection && !booking.recipientIsSender && !booking.recipientEmail) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "HUB_COLLECTION requires a recipient email address unless the sender is also the recipient.", path: ["recipientEmail"] });
  }
  for (const pair of [["pickupStateId", "pickupLgaId"], ["destinationStateId", "destinationLgaId"]]) {
    const stateField = pair[0];
    const lgaField = pair[1];
    if (Boolean(booking[stateField]) !== Boolean(booking[lgaField])) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Provide both State and LGA reference IDs together.", path: [stateField] });
    }
  }
  if (!booking.packages && (!booking.parcelCategory || !booking.parcelSize)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide legacy parcelCategory and parcelSize or at least one package.",
      path: ["packages"],
    });
  }
  if (booking.packages && (
    booking.parcelCategory || booking.parcelDescription || booking.parcelSize
    || booking.weightGrams != null || booking.lengthMm != null
    || booking.widthMm != null || booking.heightMm != null || booking.declaredValueMinor
  )) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Use either packages or legacy single-package fields, not both.",
      path: ["packages"],
    });
  }
  const dimensions = [booking.lengthMm, booking.widthMm, booking.heightMm];
  const suppliedDimensions = dimensions.filter(value => value != null).length;
  if (!booking.packages && suppliedDimensions !== 0 && suppliedDimensions !== 3) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide length, width and height together, or omit all three.",
      path: ["lengthMm"],
    });
  }
});

export const assessParcelBookingLocationsSchema = z.object({
  pickup: coordinatesSchema,
  destination: coordinatesSchema,
  pickupStateId: z.string().trim().min(1).max(128).optional(),
  pickupLgaId: z.string().trim().min(1).max(128).optional(),
  destinationStateId: z.string().trim().min(1).max(128).optional(),
  destinationLgaId: z.string().trim().min(1).max(128).optional(),
}).strict().superRefine((input, ctx) => {
  for (const [stateField, lgaField] of [
    ["pickupStateId", "pickupLgaId"],
    ["destinationStateId", "destinationLgaId"],
  ]) {
    if (Boolean(input[stateField]) !== Boolean(input[lgaField])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide both State and LGA reference IDs together.",
        path: [stateField],
      });
    }
  }
});

export const idempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);
