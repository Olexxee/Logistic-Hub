import { createGeographicIntelligenceRepository } from "../geography/geographic-intelligence.repository.js";

const activeRideAvailability = (now) => ({
  serviceType: "PASSENGER_RIDE",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
  ],
});

export function createRideBookingsRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  const geographicRepository = createGeographicIntelligenceRepository({ prismaClient });
  return {
    findByIdempotencyKey(key) {
      return prismaClient.rideBooking.findUnique({ where: { idempotencyKey: key } });
    },
    findActiveLgaInState({ stateId, lgaId }) {
      return prismaClient.lGA.findFirst({
        where: {
          id: lgaId,
          stateId,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
        },
        select: { id: true, stateId: true, name: true },
      });
    },
    findServiceableRideZones(now) {
      return prismaClient.serviceZone.findMany({
        where: {
          isActive: true,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
        },
        select: {
          id: true,
          boundaryGeoJson: true,
          state: { select: { id: true, code: true, name: true } },
          lgaId: true,
          coverageScope: true,
          lga: { select: { id: true } },
          availability: { where: activeRideAvailability(now), select: { serviceType: true, isEnabled: true } },
          lgaAssociations: {
            select: {
              stateId: true, lgaId: true,
              serviceAvailabilities: {
                where: activeRideAvailability(now),
                select: { serviceType: true, isEnabled: true },
              },
            },
          },
        },
      });
    },
    findVerifiedNigeriaAdministrativeBoundarySnapshot() {
      return geographicRepository.findVerifiedNigeriaAdministrativeBoundarySnapshot();
    },
    findApplicablePricingRules(pickupServiceZoneId, now) {
      return prismaClient.pricingRule.findMany({
        where: {
          serviceType: "PASSENGER_RIDE",
          isActive: true,
          effectiveFrom: { lte: now },
          AND: [
            { OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] },
            { OR: [{ serviceZoneId: pickupServiceZoneId }, { serviceZoneId: null }] },
          ],
        },
        orderBy: { effectiveFrom: "desc" },
      });
    },
    createWithEvent(data, { actorUserId, metadata, prepare }) {
      return prismaClient.$transaction(async (tx) => {
        // Revalidate serviceability and pricing inside the same serializable
        // transaction that persists the ride and its creation event.
        const prepared = prepare ? await prepare(tx) : null;
        const finalData = prepared?.data ?? data;
        const finalMetadata = prepared?.metadata ?? metadata;
        const created = await tx.rideBooking.create({ data: finalData });
        await tx.bookingEvent.create({
          data: {
            rideBookingId: created.id,
            actorUserId,
            eventType: "RIDE_BOOKING_CREATED",
            fromStatus: null,
            toStatus: "DRAFT",
            metadata: finalMetadata,
          },
        });
        return created;
      }, { isolationLevel: "Serializable" });
    },
    findById(id) {
      return prismaClient.rideBooking.findUnique({ where: { id } });
    },
  };
}
