import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const reason = z.string().trim().min(5).max(1000);
const serviceType = z.enum(["PARCEL_DELIVERY", "PASSENGER_RIDE", "HUB_POINT", "BUSINESS_LOGISTICS"]);

const endpointSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("STATE"), stateId: id }).strict(),
  z.object({ scope: z.literal("LGA"), stateId: id, lgaId: id }).strict(),
]);

const effectiveWindow = (value, ctx) => {
  if (value.startsAt && value.endsAt && value.endsAt <= value.startsAt) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endsAt"], message: "endsAt must be later than startsAt." });
  }
};

export const corridorListSchema = z.object({
  serviceType: serviceType.optional(),
  isEnabled: z.preprocess(value => value === "true" ? true : value === "false" ? false : value, z.boolean()).optional(),
  scope: z.enum(["STATE", "LGA"]).optional(),
  originStateId: id.optional(),
  destinationStateId: id.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();

export const corridorCreateSchema = z.object({
  origin: endpointSchema,
  destination: endpointSchema,
  serviceType,
  isEnabled: z.boolean().default(false),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  allowsLgaFallback: z.boolean().default(false),
  reason,
}).strict().superRefine((value, ctx) => {
  if (value.origin.scope !== value.destination.scope) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destination", "scope"], message: "Origin and destination must use the same endpoint scope." });
  }
  const originKey = value.origin.scope === "STATE" ? `STATE:${value.origin.stateId}` : `LGA:${value.origin.lgaId}`;
  const destinationKey = value.destination.scope === "STATE" ? `STATE:${value.destination.stateId}` : `LGA:${value.destination.lgaId}`;
  if (originKey === destinationKey) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destination"], message: "Origin and destination must differ." });
  }
  if (value.allowsLgaFallback && (value.origin.scope !== "STATE" || value.destination.scope !== "STATE")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["allowsLgaFallback"], message: "LGA fallback is only valid on State-to-State corridors." });
  }
  effectiveWindow(value, ctx);
});

export const corridorAvailabilityUpdateSchema = z.object({
  isEnabled: z.boolean(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  allowsLgaFallback: z.boolean().optional(),
  reason,
}).strict().superRefine((value, ctx) => {
  if (Object.keys(value).every(key => key === "reason")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: "At least one availability field must be supplied." });
  }
  effectiveWindow(value, ctx);
});

export const corridorIdSchema = z.object({ corridorId: id }).strict();
