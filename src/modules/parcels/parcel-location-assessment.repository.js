import { createGeographicIntelligenceRepository } from "../geography/geographic-intelligence.repository.js";
import { activeServiceAvailabilityWhere } from "../geography/service-availability.js";

const activeParcelAvailability = now => activeServiceAvailabilityWhere(now, "PARCEL_DELIVERY");

/**
 * Adapts a caller-owned Prisma transaction to the parcel location assessment
 * contract. Keeps canonical geography and parcel serviceability in one
 * reusable path for booking, partner comparison and address-specific hub search.
 */
export function createParcelLocationAssessmentRepository({ tx }) {
  if (!tx?.serviceZone?.findMany) {
    throw new TypeError("A transaction client with service-zone queries is required.");
  }
  const geographyRepository = createGeographicIntelligenceRepository({ prismaClient: tx });
  return {
    findServiceableParcelZones(now) {
      return tx.serviceZone.findMany({
        where: {
          isActive: true,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
          availability: { some: activeParcelAvailability(now) },
        },
        select: {
          id: true,
          code: true,
          name: true,
          boundaryGeoJson: true,
          state: { select: { id: true, code: true, name: true, country: { select: { code: true } } } },
          lga: { select: { id: true, code: true, name: true } },
          coverageScope: true,
          lgaAssociations: { select: { lgaId: true, stateId: true } },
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
}
