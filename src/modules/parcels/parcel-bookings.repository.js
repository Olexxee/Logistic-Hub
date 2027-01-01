import { createGeographicIntelligenceRepository } from "../geography/geographic-intelligence.repository.js";

const activeParcelAvailability = (now) => ({
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
  ],
});

export function createParcelBookingsRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  const geographicRepository = createGeographicIntelligenceRepository({ prismaClient });
  return {
    findByIdempotencyKey(key) {
      return prismaClient.parcelBooking.findUnique({ where: { idempotencyKey: key }, include: { parcelPackages: { orderBy: { packageSequence: "asc" } } } });
    },
    findByIdempotencyKeyForSender(key, senderId) {
      return prismaClient.parcelBooking.findFirst({
        where: { idempotencyKey: key, senderId },
        include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
      });
    },
    findServiceableParcelZones(now) {
      return prismaClient.serviceZone.findMany({
        where: {
          isActive: true,
          state: { isActive: true, country: { isActive: true, code: "NG" } },
        },
        select: {
          id: true, code: true, name: true, boundaryGeoJson: true,
          state: { select: { id: true, code: true, name: true, country: { select: { code: true } } } },
          lga: { select: { id: true, code: true, name: true } },
          coverageScope: true,
          availability: { where: activeParcelAvailability(now), select: { serviceType: true, isEnabled: true } },
          lgaAssociations: {
            select: {
              lgaId: true, stateId: true,
              serviceAvailabilities: {
                where: activeParcelAvailability(now),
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
    findActiveLgaInState({ stateId, lgaId }) {
      return prismaClient.lGA.findFirst({
        where: { id: lgaId, stateId, state: { isActive: true, country: { isActive: true, code: "NG" } } },
        select: { id: true, stateId: true, name: true },
      });
    },
    findActiveParcelZones(zoneIds, now) {
      return prismaClient.serviceZone.findMany({
        where: {
          id: { in: zoneIds }, isActive: true,
          state: { isActive: true, country: { isActive: true } },
          availability: { some: activeParcelAvailability(now) },
        },
        select: { id: true },
      });
    },
    findApplicablePricingRules(pickupServiceZoneId, now) {
      return prismaClient.pricingRule.findMany({
        where: {
          serviceType: "PARCEL_DELIVERY", isActive: true, effectiveFrom: { lte: now },
          AND: [
            { OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] },
            { OR: [{ serviceZoneId: pickupServiceZoneId }, { serviceZoneId: null }] },
          ],
        },
        orderBy: { effectiveFrom: "desc" },
      });
    },
    createWithEvent(data, { actorUserId, metadata, packages = [], prepare }) {
      return prismaClient.$transaction(async (tx) => {
        // The prepare hook revalidates serviceability and pricing using this
        // transaction's client immediately before the booking is persisted.
        const prepared = prepare ? await prepare(tx) : null;
        const finalData = prepared?.data ?? data;
        const finalMetadata = prepared?.metadata ?? metadata;
        const finalPackages = prepared?.packages ?? packages;
        const created = await tx.parcelBooking.create({
          data: { ...finalData, parcelPackages: { create: finalPackages } },
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        });
        await tx.bookingEvent.create({
          data: {
            parcelBookingId: created.id, actorUserId,
            eventType: "PARCEL_BOOKING_CREATED", fromStatus: null, toStatus: "DRAFT", metadata: finalMetadata,
          },
        });
        return created;
      }, { isolationLevel: "Serializable" });
    },
    updateDraftWithEvent(id, senderId, { actorUserId, payloadHash, expectedUpdatedAt, prepare }) {
      return prismaClient.$transaction(async tx => {
        const current = await tx.parcelBooking.findFirst({
          where: { id, senderId },
          include: {
            parcelPackages: { orderBy: { packageSequence: "asc" } },
            events: { where: { eventType: "PARCEL_BOOKING_DRAFT_UPDATED" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { metadata: true } },
            deliveryLegs: { select: { id: true }, take: 1 },
            assignments: { select: { id: true }, take: 1 },
            offers: { select: { id: true }, take: 1 },
            paymentAttempts: { select: { id: true }, take: 1 },
            custodyHandovers: { select: { id: true }, take: 1 },
            hubIntakeRecords: { select: { id: true }, take: 1 },
            additionalOperations: { select: { id: true }, take: 1 },
            quotes: { where: { status: "ACCEPTED" }, select: { id: true }, take: 1 },
          },
        });
        if (!current) return { notFound: true };
        if (payloadHash && current.events?.[0]?.metadata?.payloadHash === payloadHash) {
          return { booking: current, replay: true };
        }
        const hasExecution = [
          current.deliveryLegs, current.assignments, current.offers,
          current.paymentAttempts, current.custodyHandovers, current.hubIntakeRecords,
          current.additionalOperations, current.quotes,
        ].some(records => records?.length > 0);
        if (current.status !== "DRAFT" || current.paymentStatus !== "INITIALIZED"
          || current.customerPayableMinor != null || current.paidAt || hasExecution) {
          return { conflict: {
            code: "BOOKING_NOT_EDITABLE",
            message: "Only an unpaid draft with no accepted quote or fulfilment activity can be edited.",
          } };
        }

        if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
          return { conflict: {
            code: "BOOKING_VERSION_CONFLICT",
            message: "This draft was changed after it was loaded. Reload the latest version before editing again.",
          } };
        }
        const prepared = await prepare(tx, current);
        const updated = await tx.parcelBooking.updateMany({
          where: {
            id, senderId, status: "DRAFT", paymentStatus: "INITIALIZED",
            updatedAt: current.updatedAt,
          },
          data: prepared.data,
        });
        if (updated.count !== 1) {
          return { conflict: {
            code: "BOOKING_UPDATE_CONFLICT",
            message: "The draft changed while it was being updated. Reload it and try again.",
          } };
        }

        await tx.parcelBookingPackage.deleteMany({ where: { parcelBookingId: id } });
        if (prepared.packages.length) {
          await tx.parcelBookingPackage.createMany({
            data: prepared.packages.map(pkg => ({ ...pkg, parcelBookingId: id })),
          });
        }
        await tx.shipmentQuote.updateMany({
          where: { parcelBookingId: id, status: "OFFERED" },
          data: { status: "SUPERSEDED" },
        });
        await tx.bookingEvent.create({
          data: {
            parcelBookingId: id,
            actorUserId,
            eventType: "PARCEL_BOOKING_DRAFT_UPDATED",
            fromStatus: "DRAFT",
            toStatus: "DRAFT",
            metadata: prepared.metadata,
          },
        });
        const booking = await tx.parcelBooking.findUnique({
          where: { id },
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        });
        return { booking };
      }, { isolationLevel: "Serializable" });
    },
    findById(id) {
      return prismaClient.parcelBooking.findUnique({ where: { id }, include: { parcelPackages: { orderBy: { packageSequence: "asc" } } } });
    },
    findCustomerTrackingByBookingId(parcelBookingId, senderId) {
      return prismaClient.parcelBooking.findFirst({
        where: { id: parcelBookingId, senderId },
        select: {
          id: true,
          publicReference: true,
          status: true,
          paymentStatus: true,
          pricingSnapshot: true,
          createdAt: true,
          updatedAt: true,
          events: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 100,
            select: { id: true, toStatus: true, createdAt: true },
          },
          deliveryLegs: {
            orderBy: { sequence: "asc" },
            select: {
              id: true, sequence: true, type: true, status: true,
              plannedAt: true, assignedAt: true, pickedUpAt: true,
              startedAt: true, completedAt: true, updatedAt: true,
              originServiceZone: { select: { id: true, name: true } },
              destinationServiceZone: { select: { id: true, name: true } },
              originHubPoint: { select: { id: true, name: true } },
              destinationHubPoint: { select: { id: true, name: true } },
              assignments: {
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 1,
                select: { status: true, acceptedAt: true, pickupAt: true, startedAt: true, completedAt: true },
              },
              partnerAssignments: {
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 1,
                select: {
                  status: true, assignedAt: true, acceptedAt: true, startedAt: true, completedAt: true,
                  partner: { select: { displayName: true } },
                },
              },
            },
          },
          custodyHandovers: {
            where: { status: "CONFIRMED", confirmedAt: { not: null } },
            orderBy: [{ confirmedAt: "asc" }, { id: "asc" }],
            select: {
              id: true, deliveryLegId: true, confirmedAt: true,
              hubPoint: { select: { name: true } },
            },
          },
          hubIntakeRecords: {
            where: { status: "RECEIVED" },
            orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
            select: {
              id: true, deliveryLegId: true, receivedAt: true,
              hubPoint: { select: { name: true } },
            },
          },
        },
      });
    },
    findDeliveryLegsByBookingId(parcelBookingId) {
      return prismaClient.deliveryLeg.findMany({
        where: { parcelBookingId },
        orderBy: { sequence: "asc" },
        include: {
          originServiceZone: { select: { id: true, name: true } },
          destinationServiceZone: { select: { id: true, name: true } },
          originHubPoint: { select: { id: true, name: true } },
          destinationHubPoint: { select: { id: true, name: true } },
          assignments: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true, status: true, acceptedAt: true, pickupAt: true,
              startedAt: true, completedAt: true,
            },
          },
          partnerAssignments: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true, status: true,
              partner: { select: { id: true, displayName: true } },
            },
          },
        },
      });
    },
    listVisible({ senderId, includeAll, status, paymentStatus, reference, pickupServiceZoneId, destinationServiceZoneId, createdFrom, createdTo, skip, take }) {
      const where = {
        ...(includeAll ? {} : { senderId }),
        ...(status ? { status } : {}),
        ...(paymentStatus ? { paymentStatus } : {}),
        ...(reference ? { publicReference: { contains: reference, mode: "insensitive" } } : {}),
        ...(pickupServiceZoneId ? { pickupServiceZoneId } : {}),
        ...(destinationServiceZoneId ? { destinationServiceZoneId } : {}),
        ...(createdFrom || createdTo ? { createdAt: { ...(createdFrom ? { gte: createdFrom } : {}), ...(createdTo ? { lte: createdTo } : {}) } } : {}),
      };
      return Promise.all([
        prismaClient.parcelBooking.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take,
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        }),
        prismaClient.parcelBooking.count({ where }),
      ]).then(([items, total]) => ({ items, total }));
    },
  };
}
