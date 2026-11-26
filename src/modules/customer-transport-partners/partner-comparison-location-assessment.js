import { assessParcelBookingLocations } from "../parcels/parcel-booking-location-assessment.js";
import { createParcelLocationAssessmentRepository } from "../parcels/parcel-location-assessment.repository.js";

/**
 * Partner price comparison is a parcel-corridor consumer. It uses the same
 * coordinate -> service-zone -> canonical-admin assessment as parcel booking.
 * The supplied tx is the caller's Serializable transaction.
 */
export function assessPartnerComparisonLocations({ tx, input, now }) {
  const db = createParcelLocationAssessmentRepository({ tx });
  return assessParcelBookingLocations({
    db,
    input: { pickup: input.pickup, destination: input.destination },
    now,
  });
}
