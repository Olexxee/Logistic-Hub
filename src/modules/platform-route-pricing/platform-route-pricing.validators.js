import { z } from "zod";
import { isCanonicalPlatformRouteWeightBand } from "./platform-route-weight-bands.js";
import { isSupportedPackageCategory } from "../../shared/domain/package-categories.js";

const id = z.string().trim().min(1).max(128);
const reason = z.string().trim().min(5).max(1000);

const legacyLocator = {
  originServiceZoneId: id,
  destinationServiceZoneId: id,
  geographicCorridorId: z.never().optional(),
};
const canonicalLocator = {
  originServiceZoneId: z.never().optional(),
  destinationServiceZoneId: z.never().optional(),
  geographicCorridorId: id,
};

const availabilityBase = {
  serviceType: z.literal("PARCEL_DELIVERY").default("PARCEL_DELIVERY"),
  isEnabled: z.boolean(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  reason,
};

export const availabilitySchema = z.union([
  z.object({ ...legacyLocator, ...availabilityBase }).strict()
    .refine(value => value.originServiceZoneId !== value.destinationServiceZoneId, {
      message: "Origin and destination must differ.",
      path: ["destinationServiceZoneId"],
    }),
  z.object({ ...canonicalLocator, ...availabilityBase }).strict(),
]).refine(value => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
  message: "endsAt must be later than startsAt.",
  path: ["endsAt"],
});

export const availabilityListSchema = z.object({
  originServiceZoneId: id.optional(),
  destinationServiceZoneId: id.optional(),
  geographicCorridorId: id.optional(),
  serviceType: z.literal("PARCEL_DELIVERY").optional(),
}).strict().refine(value => !(value.geographicCorridorId && (value.originServiceZoneId || value.destinationServiceZoneId)), {
  message: "Filter by either a geographic corridor or a legacy service-zone pair, not both.",
});

const rateFields = {
  serviceType: z.literal("PARCEL_DELIVERY").default("PARCEL_DELIVERY"),
  parcelCategory: z.string().trim().min(2).max(80).refine(isSupportedPackageCategory, {
    message: "Select a supported parcel category.",
  }),
  minWeightGrams: z.number().int().positive(),
  maxWeightGrams: z.number().int().positive(),
  maxLengthMm: z.number().int().positive().nullable().optional(),
  maxWidthMm: z.number().int().positive().nullable().optional(),
  maxHeightMm: z.number().int().positive().nullable().optional(),
  currency: z.string().trim().length(3).default("NGN").transform(value => value.toUpperCase()),
  customerTransportChargeMinor: z.string().regex(/^[1-9][0-9]{0,14}$/),
  platformChargeMinor: z.string().regex(/^(0|[1-9][0-9]{0,14})$/).default("0"),
  driverPayoutMinor: z.string().regex(/^[1-9][0-9]{0,14}$/),
  estimatedTransitMinutes: z.number().int().positive().nullable().optional(),
  effectiveFrom: z.coerce.date().default(() => new Date()),
  effectiveUntil: z.coerce.date().nullable().optional(),
  reason,
};

export const rateSchema = z.union([
  z.object({ ...legacyLocator, ...rateFields }).strict()
    .refine(value => value.originServiceZoneId !== value.destinationServiceZoneId, {
      message: "Origin and destination must differ.",
      path: ["destinationServiceZoneId"],
    }),
  z.object({ ...canonicalLocator, ...rateFields }).strict(),
]).refine(value => isCanonicalPlatformRouteWeightBand(value.minWeightGrams, value.maxWeightGrams), {
  message: "Select exactly one of the seven supported platform weight bands (0.001–30.000 kg).",
  path: ["minWeightGrams"],
}).refine(value => !value.effectiveUntil || value.effectiveUntil > value.effectiveFrom, {
  message: "effectiveUntil must be later than effectiveFrom.",
  path: ["effectiveUntil"],
});

export const updateRateSchema = rateSchema;
export const reasonSchema = z.object({ reason }).strict();
export const listSchema = z.object({
  originServiceZoneId: id.optional(),
  destinationServiceZoneId: id.optional(),
  geographicCorridorId: id.optional(),
  status: z.enum(["DRAFT", "ACTIVE", "RETIRED"]).optional(),
}).strict().refine(value => !(value.geographicCorridorId && (value.originServiceZoneId || value.destinationServiceZoneId)), {
  message: "Filter by either a geographic corridor or a legacy service-zone pair, not both.",
});
