import { z } from "zod";
import { serviceTypeSchema } from "./service-zones.schemas.js";

export const serviceAvailabilityAdminSchema = z.object({
  serviceType: serviceTypeSchema,
  isEnabled: z.boolean(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
}).strict().refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
  message: "endsAt must be later than startsAt.", path: ["endsAt"],
});

export const createServiceZoneAdminSchema = z.object({
  stateId: z.string().trim().min(1).max(128),
  code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(2).max(120),
  availability: z.array(serviceAvailabilityAdminSchema).max(4).optional(),
}).strict().superRefine((value, context) => {
  const types = value.availability?.map(item => item.serviceType) ?? [];
  if (new Set(types).size !== types.length) context.addIssue({
    code: "custom", path: ["availability"], message: "Each service type can only be configured once.",
  });
});

export const updateServiceZoneAdminSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(120).optional(),
}).strict().refine(value => Object.keys(value).length > 0, "At least one field must be supplied");

export const serviceZoneStatusAdminSchema = z.object({ isActive: z.boolean() }).strict();

export const serviceZoneRidePricingAdminSchema = z.object({
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  fixedConnectionFeeMinor: z.string().regex(/^\d{1,15}$/),
  minimumDriverFareMinor: z.string().regex(/^\d{1,15}$/),
}).strict();

export const serviceAvailabilityBatchAdminSchema = z.object({
  services: z.array(serviceAvailabilityAdminSchema).min(1).max(4),
}).strict().superRefine((value, context) => {
  const types = value.services.map(item => item.serviceType);
  if (new Set(types).size !== types.length) context.addIssue({
    code: "custom", path: ["services"], message: "Each service type can only be updated once per request.",
  });
});

export const serviceZoneLgaSelectionAdminSchema = z.object({
  lgaIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
}).strict().superRefine((value, context) => {
  if (new Set(value.lgaIds).size !== value.lgaIds.length) context.addIssue({
    code: "custom", path: ["lgaIds"], message: "An LGA can only be selected once.",
  });
});

export const lgaServiceAvailabilityBatchAdminSchema = z.object({
  services: z.array(serviceAvailabilityAdminSchema).min(1).max(4),
}).strict().superRefine((value, context) => {
  const types = value.services.map(item => item.serviceType);
  if (new Set(types).size !== types.length) context.addIssue({
    code: "custom", path: ["services"], message: "Each service type can only be configured once per LGA.",
  });
});
