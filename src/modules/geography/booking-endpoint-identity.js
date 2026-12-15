import { ConflictError } from "../../shared/http/app-error.js";

/**
 * Converts the canonical geography assessment into the persisted endpoint
 * identity contract used by bookings and downstream dispatch.
 *
 * This deliberately accepts only server-resolved identities. Client assertions
 * are validated by the assessment service but are never the source of truth.
 */
export function createBookingEndpointIdentity({ pickup, destination } = {}) {
  const endpoints = [
    ["pickup", pickup],
    ["destination", destination],
  ];
  for (const [label, location] of endpoints) {
    if (!location?.stateId || !location?.lgaId) {
      throw new ConflictError(
        `The ${label} endpoint has no canonical State/LGA identity. The booking cannot be created.`,
        "BOOKING_ADMINISTRATIVE_IDENTITY_REQUIRED",
      );
    }
  }

  return {
    pickupStateId: pickup.stateId,
    pickupLgaId: pickup.lgaId,
    destinationStateId: destination.stateId,
    destinationLgaId: destination.lgaId,
  };
}
