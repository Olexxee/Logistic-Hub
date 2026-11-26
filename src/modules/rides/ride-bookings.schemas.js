import { z } from "zod";

const coordinatesSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

export const createRideBookingSchema = z.object({
  // Optional compatibility hints only. The server always resolves the actual
  // service zones from the submitted coordinates.
  pickupServiceZoneId: z.string().trim().min(1).max(128).optional(),
  destinationServiceZoneId: z.string().trim().min(1).max(128).optional(),
  pickupAddress: z.string().trim().min(3).max(500),
  pickup: coordinatesSchema,
  destinationAddress: z.string().trim().min(3).max(500),
  destination: coordinatesSchema,
  vehicleType: z.enum(["BICYCLE", "MOTORCYCLE", "CAR", "VAN", "PICKUP", "TRUCK"]),
}).strict();

export const rideIdempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);
