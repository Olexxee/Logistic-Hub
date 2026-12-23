import { assessParcelBookingLocations } from "../parcels/parcel-booking-location-assessment.js";
import { createParcelLocationAssessmentRepository } from "../parcels/parcel-location-assessment.repository.js";

/**
 * Partner price comparison is a parcel-corridor consumer. Customer-confirmed
 * State/LGA IDs use the shared canonical identity path; coordinate-only legacy
 * callers retain the verified spatial-inference compatibility path.
 * The supplied tx is the caller's Serializable transaction.
 */
export function assessPartnerComparisonLocations({ tx, input, now }) {
  const db = createParcelLocationAssessmentRepository({ tx });
  return assessParcelBookingLocations({
    db,
    input: {
      pickup: input.pickup,
      destination: input.destination,
      pickupStateId: input.pickupStateId,
      pickupLgaId: input.pickupLgaId,
      destinationStateId: input.destinationStateId,
      destinationLgaId: input.destinationLgaId,
    },
    now,
  });
}
