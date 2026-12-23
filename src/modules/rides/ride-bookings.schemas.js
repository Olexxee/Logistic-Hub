import { z } from "zod";

const coordinatesSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

export const createRideBookingSchema = z.object({
  // Optional legacy compatibility hints. The server always resolves the
  // authoritative service zones from canonical State/LGA identity.
  pickupServiceZoneId: z.string().trim().min(1).max(128).optional(),
  destinationServiceZoneId: z.string().trim().min(1).max(128).optional(),
  // Customer-confirmed canonical identity. All four identifiers are required
  // together; coordinate-only requests remain a legacy inference path.
  pickupStateId: z.string().trim().min(1).max(128).optional(),
  pickupLgaId: z.string().trim().min(1).max(128).optional(),
  destinationStateId: z.string().trim().min(1).max(128).optional(),
  destinationLgaId: z.string().trim().min(1).max(128).optional(),
  pickupAddress: z.string().trim().min(3).max(500),
  pickup: coordinatesSchema,
  destinationAddress: z.string().trim().min(3).max(500),
  destination: coordinatesSchema,
  vehicleType: z.enum(["BICYCLE", "MOTORCYCLE", "CAR", "VAN", "PICKUP", "TRUCK"]),
}).strict().superRefine((value, context) => {
  const fields = [
    ["pickupStateId", "pickupLgaId"],
    ["destinationStateId", "destinationLgaId"],
  ];
  const hasAnyAdministrativeIdentity = fields.flat().some(field => value[field] !== undefined);
  if (!hasAnyAdministrativeIdentity) return;

  for (const [stateField, lgaField] of fields) {
    if (!value[stateField]) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [stateField],
        message: "State is required when canonical administrative identity is supplied.",
      });
    }
    if (!value[lgaField]) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [lgaField],
        message: "LGA is required when canonical administrative identity is supplied.",
      });
    }
  }
});

export const rideIdempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);
