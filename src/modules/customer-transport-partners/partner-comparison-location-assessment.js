import { assessParcelBookingLocations } from "../parcels/parcel-booking-location-assessment.js";
import { createGeographicIntelligenceRepository } from "../geography/geographic-intelligence.repository.js";

const activeParcelAvailability = now => ({
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
  ],
});

/**
 * Partner price comparison is a parcel-corridor consumer. It uses the same
 * coordinate -> service-zone -> canonical-admin assessment as parcel booking.
 * The supplied tx is the caller's Serializable transaction.
 */
export async function assessPartnerComparisonLocations({ tx, input, now }) {
  if (!tx?.serviceZone?.findMany) {
    throw new TypeError("A transaction client with service-zone queries is required.");
  }

  const geographyRepository = createGeographicIntelligenceRepository({ prismaClient: tx });
  const db = {
    findServiceableParcelZones(assessedAt) {
      return tx.serviceZone.findMany({
        where: {
          isActive: true,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
          availability: { some: activeParcelAvailability(assessedAt) },
        },
        select: {
          id: true,
          code: true,
          name: true,
          boundaryGeoJson: true,
          state: { select: { id: true, code: true, name: true, country: { select: { code: true } } } },
          lga: { select: { id: true, code: true, name: true } },
        },
      });
    },
    findVerifiedNigeriaAdministrativeBoundarySnapshot() {
      return geographyRepository.findVerifiedNigeriaAdministrativeBoundarySnapshot();
    },
    findActiveLgaInState({ stateId, lgaId }) {
      return tx.lGA.findFirst({
        where: {
          id: lgaId,
          stateId,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
        },
        select: { id: true, stateId: true, name: true },
      });
    },
  };

  return assessParcelBookingLocations({
    db,
    input: { pickup: input.pickup, destination: input.destination },
    now,
  });
}
