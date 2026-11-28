import { z } from "zod";

const optionalText = (max) => z.string().trim().max(max).nullable().optional();
const jsonObject = z.record(z.string(), z.unknown()).nullable().optional();
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const slot = z.object({ opensAt: time, closesAt: time }).strict()
  .refine(value => value.closesAt > value.opensAt, { message: "Closing time must be later than opening time.", path: ["closesAt"] });
const weekdays = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
export const openingHoursAdminSchema = z.object(Object.fromEntries(
  weekdays.map(day => [day, z.array(slot).max(3)])
)).strict();
export const capacityConfigAdminSchema = z.object({
  maxParcels: z.number().int().min(1).max(100000),
  maxWeightGrams: z.number().int().min(1).max(100000000).optional(),
  maxVolumeCm3: z.number().int().min(1).max(1000000000).optional(),
}).strict();

export const createHubPointAdminSchema = z.object({
  partnerId: z.string().trim().min(1).max(128).optional(),
  serviceZoneId: z.string().trim().min(1).max(128),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(500),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  operatorName: optionalText(120),
  operatorPhone: optionalText(32),
  openingHours: openingHoursAdminSchema.nullable().optional(),
  acceptedParcelTypes: z.array(z.string().trim().min(1).max(60)).min(1).max(30).optional(),
  capacityConfig: capacityConfigAdminSchema.nullable().optional(),
  reason: z.string().trim().min(5).max(1000),
}).strict();

const adminMutationReason = z.string().trim().min(5).max(1000);

export const updateHubPointAdminSchema = createHubPointAdminSchema
  .omit({ serviceZoneId: true, partnerId: true })
  .partial()
  .extend({ reason: adminMutationReason })
  .refine((value) => Object.keys(value).some(key => key !== "reason"), "At least one hub field must be supplied");

export const hubPointStatusAdminSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "CLOSED"]),
  reason: adminMutationReason,
}).strict();

export const hubOperatorVerificationSchema = z.object({
  verificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED", "EXPIRED"]),
  reason: adminMutationReason,
  notes: z.string().trim().max(500).optional(),
}).strict();

export const hubPublicServiceAdminSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
  isDiscoverable: z.boolean(),
  acceptsDropOff: z.boolean(),
  supportsCollection: z.boolean(),
  customerInstructions: z.string().trim().max(500).nullable().optional(),
  publicNotice: z.string().trim().max(500).nullable().optional(),
  unavailableFrom: z.string().datetime({ offset: true }).nullable().optional(),
  unavailableUntil: z.string().datetime({ offset: true }).nullable().optional(),
  unavailableNotice: z.string().trim().max(500).nullable().optional(),
}).strict().refine(value => !value.isDiscoverable || value.acceptsDropOff || value.supportsCollection, {
  message: "A discoverable parcel hub must offer drop-off, collection, or both.",
  path: ["isDiscoverable"],
}).refine(value => !value.unavailableFrom || !value.unavailableUntil || new Date(value.unavailableUntil) > new Date(value.unavailableFrom), {
  message: "Temporary unavailability end must be later than its start.",
  path: ["unavailableUntil"],
}).refine(value => !value.unavailableUntil || Boolean(value.unavailableFrom), {
  message: "Temporary unavailability end requires a start time.",
  path: ["unavailableUntil"],
});
