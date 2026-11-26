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
  return {
    findByIdempotencyKey(key) {
      return prismaClient.rideBooking.findUnique({ where: { idempotencyKey: key } });
    },
    findServiceableRideZones(now) {
      return prismaClient.serviceZone.findMany({
        where: {
          isActive: true,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
          availability: { some: activeRideAvailability(now) },
        },
        select: {
          id: true,
          boundaryGeoJson: true,
          state: { select: { id: true, code: true, name: true } },
          lga: { select: { id: true, code: true, name: true } },
        },
      });
    },
    findVerifiedNigeriaAdministrativeBoundarySnapshot() {
      return prismaClient.administrativeBoundaryDataset.findFirst({
        where: {
          sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
          verificationStatus: "VERIFIED",
          verifiedAt: { not: null },
          verificationReportSha256: { not: null },
        },
        orderBy: [{ verifiedAt: "desc" }, { createdAt: "desc" }],
      }).then(async dataset => {
        if (!dataset) return null;
        const [features, stateMappings, lgaMappings] = await Promise.all([
          prismaClient.administrativeBoundaryFeature.findMany({
            where: { datasetId: dataset.id },
            select: { id: true, datasetId: true, level: true, sourceFeatureId: true, sourceCode: true, parentSourceCode: true, geometry: true },
          }),
          prismaClient.administrativeBoundaryStateMapping.findMany({
            where: { datasetId: dataset.id },
            select: { id: true, datasetId: true, featureId: true, stateId: true, reviewStatus: true, canonicalSnapshotKey: true },
          }),
          prismaClient.administrativeBoundaryLgaMapping.findMany({
            where: { datasetId: dataset.id },
            select: { id: true, datasetId: true, featureId: true, stateId: true, lgaId: true, reviewStatus: true, canonicalSnapshotKey: true },
          }),
        ]);
        return { dataset, features, stateMappings, lgaMappings };
      });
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
    createWithEvent(data, { actorUserId, metadata }) {
      return prismaClient.$transaction(async (tx) => {
        const created = await tx.rideBooking.create({ data });
        await tx.bookingEvent.create({
          data: {
            rideBookingId: created.id,
            actorUserId,
            eventType: "RIDE_BOOKING_CREATED",
            fromStatus: null,
            toStatus: "DRAFT",
            metadata,
          },
        });
        return created;
      });
    },
    findById(id) {
      return prismaClient.rideBooking.findUnique({ where: { id } });
    },
  };
}
