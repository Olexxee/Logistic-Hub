import { assessPartnerComparisonLocations } from "./partner-comparison-location-assessment.js";
import { resolveDeliveryRoute } from "../delivery-legs/delivery-route-planner.js";
import { assessEndToEndPartnerRates } from "../partner-pricing/end-to-end-partner-rate-assessment.service.js";

const effectiveAt = now => ({
  effectiveFrom: { lte: now },
  AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
});

function publicProfileView(profile) {
  return {
    displayName: profile.displayName,
    description: profile.description,
    logoUrl: profile.logoUrl,
    websiteUrl: profile.websiteUrl,
  };
}

function activePublicRateWhere(now) {
  return {
    isActive: true,
    serviceType: "PARCEL_DELIVERY",
    OR: [
      { geographicCorridorId: null },
      {
        geographicCorridor: {
          is: {
            serviceType: "PARCEL_DELIVERY",
            isEnabled: true,
            startsAt: { lte: now },
            OR: [{ endsAt: null }, { endsAt: { gt: now } }],
          },
        },
      },
    ],
  };
}

export function createCustomerTransportPartnersService({
  prismaClient,
  clock = () => new Date(),
  locationAssessor = assessPartnerComparisonLocations,
  routeResolver = resolveDeliveryRoute,
  partnerRateAssessor = assessEndToEndPartnerRates,
}) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async listDirectory({ page = 1, limit = 20 }) {
      const now = clock();
      const where = {
        status: "APPROVED",
        consentAt: { not: null },
        partner: {
          status: "ACTIVE",
          verificationStatus: "VERIFIED",
          agreements: {
            some: {
              status: "ACTIVE",
              ...effectiveAt(now),
              rateCards: {
                some: {
                  status: "ACTIVE",
                  ...effectiveAt(now),
                  rates: { some: activePublicRateWhere(now) },
                },
              },
            },
          },
        },
      };
      const [profiles, total] = await Promise.all([
        prismaClient.transportPartnerPublicProfile.findMany({
          where, skip: (page - 1) * limit, take: limit, orderBy: [{ displayName: "asc" }, { id: "asc" }],
          include: {
            partner: {
              select: {
                agreements: {
                  where: { status: "ACTIVE", ...effectiveAt(now) },
                  select: {
                    rateCards: {
                      where: { status: "ACTIVE", ...effectiveAt(now) },
                      select: {
                        rates: {
                          where: activePublicRateWhere(now),
                          select: {
                            originServiceZone: { select: { name: true, state: { select: { name: true } } } },
                            destinationServiceZone: { select: { name: true, state: { select: { name: true } } } },
                            geographicCorridor: {
                              select: {
                                originEndpoint: {
                                  select: { state: { select: { name: true } }, lga: { select: { name: true } } },
                                },
                                destinationEndpoint: {
                                  select: { state: { select: { name: true } }, lga: { select: { name: true } } },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        prismaClient.transportPartnerPublicProfile.count({ where }),
      ]);
      const items = profiles.map(profile => {
        const corridors = new Map();
        for (const agreement of profile.partner.agreements) {
          for (const card of agreement.rateCards) {
            for (const rate of card.rates) {
              const originEndpoint = rate.geographicCorridor?.originEndpoint;
              const destinationEndpoint = rate.geographicCorridor?.destinationEndpoint;
              const origin = originEndpoint
                ? (originEndpoint.lga?.name
                  ? `${originEndpoint.lga.name}, ${originEndpoint.state.name}`
                  : originEndpoint.state.name)
                : rate.originServiceZone
                  ? `${rate.originServiceZone.name}, ${rate.originServiceZone.state.name}`
                  : null;
              const destination = destinationEndpoint
                ? (destinationEndpoint.lga?.name
                  ? `${destinationEndpoint.lga.name}, ${destinationEndpoint.state.name}`
                  : destinationEndpoint.state.name)
                : rate.destinationServiceZone
                  ? `${rate.destinationServiceZone.name}, ${rate.destinationServiceZone.state.name}`
                  : null;
              if (!origin || !destination) continue;
              const label = `${origin} → ${destination}`;
              corridors.set(label, label);
            }
          }
        }
        return { ...publicProfileView(profile), coverageCorridors: [...corridors.values()] };
      });
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    },

    async comparePrices(input) {
      const now = clock();
      return prismaClient.$transaction(async tx => {
        const locations = await locationAssessor({ tx, input, now });
        const zones = {
          pickupServiceZoneId: locations.pickupZone.id,
          destinationServiceZoneId: locations.destinationZone.id,
        };
        const packages = input.packages.map((pkg, index) => ({
          id: `comparison-package-${index + 1}`,
          packageSequence: index + 1,
          ...pkg,
        }));
        const route = await routeResolver({
          tx,
          booking: {
            ...zones,
            pickupLatitude: input.pickup.latitude,
            pickupLongitude: input.pickup.longitude,
            destinationLatitude: input.destination.latitude,
            destinationLongitude: input.destination.longitude,
            packages,
          },
          now,
        });
        if (route.routeMode !== "END_TO_END") {
          return {
            status: "UNSUPPORTED_ROUTE_MODE",
            routeMode: route.routeMode,
            message: "Public partner price comparison is available only for end-to-end contracted routes. This does not change the route or booking price.",
            assessedAt: now,
          };
        }
        const assessment = await partnerRateAssessor({
          tx,
          originServiceZoneId: zones.pickupServiceZoneId,
          destinationServiceZoneId: zones.destinationServiceZoneId,
          ...(input.pickupStateId ? {
            originStateId: locations.pickupAdministrativeLocation.stateId,
            originLgaId: locations.pickupAdministrativeLocation.lgaId,
            destinationStateId: locations.destinationAdministrativeLocation.stateId,
            destinationLgaId: locations.destinationAdministrativeLocation.lgaId,
          } : {}),
          packages,
          currency: input.currency,
          now,
        });
        if (assessment.status !== "QUOTED") {
          return { status: assessment.status, routeMode: route.routeMode, message: assessment.reason, assessedAt: now, options: [] };
        }
        const partnerIds = assessment.options.map(option => option.partnerId);
        const profiles = await tx.transportPartnerPublicProfile.findMany({
          where: {
            partnerId: { in: partnerIds },
            status: "APPROVED",
            consentAt: { not: null },
            partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
          },
          select: { partnerId: true, displayName: true, description: true, logoUrl: true, websiteUrl: true },
        });
        const byPartner = new Map(profiles.map(profile => [profile.partnerId, profile]));
        const seenPartners = new Set();
        const options = assessment.options.filter(option => {
          if (!byPartner.has(option.partnerId) || seenPartners.has(option.partnerId)) return false;
          seenPartners.add(option.partnerId);
          return true;
        }).map(option => {
          const profile = byPartner.get(option.partnerId);
          return {
            partner: publicProfileView(profile),
            currency: input.currency,
            partnerTransportChargeMinor: option.transportChargeMinor.toString(),
            platformConnectionFeeMinor: option.platformChargeMinor.toString(),
            totalEstimateMinor: option.totalCustomerChargeMinor.toString(),
          };
        });
        return {
          status: options.length ? "QUOTED" : "NO_PUBLIC_PARTNER_COVERAGE",
          routeMode: route.routeMode,
          currency: input.currency,
          assessedAt: now,
          expiresAt: new Date(now.getTime() + 2 * 60_000),
          options,
        };
      }, { isolationLevel: "Serializable" });
    },

    async requestListing({ partnerId, userId, input }) {
      return prismaClient.$transaction(async tx => {
        const membership = await tx.transportPartnerMember.findFirst({
          where: { partnerId, userId, role: "OWNER", isActive: true, user: { role: { not: "ADMIN" } }, partner: { status: "ACTIVE", verificationStatus: "VERIFIED" } },
          include: { partner: { include: { publicProfile: true } } },
        });
        if (!membership) return { forbidden: true };
        const now = clock();
        const existing = membership.partner.publicProfile;
        const profile = await tx.transportPartnerPublicProfile.upsert({
          where: { partnerId: membership.partnerId },
          create: {
            partnerId: membership.partnerId, status: "REQUESTED",
            displayName: input.displayName, description: input.description,
            logoUrl: input.logoUrl ?? null, websiteUrl: input.websiteUrl ?? null,
            consentAt: now, requestedByUserId: userId,
          },
          update: {
            status: "REQUESTED", displayName: input.displayName, description: input.description,
            logoUrl: input.logoUrl ?? null, websiteUrl: input.websiteUrl ?? null,
            consentAt: now, requestedByUserId: userId,
            reviewedByUserId: null, reviewedAt: null, reviewReason: null,
          },
        });
        await tx.operationalAuditEvent.create({
          data: {
            actorUserId: userId, entityType: "TRANSPORT_PARTNER_PUBLIC_PROFILE",
            entityId: profile.id, action: existing?.status === "APPROVED" ? "PUBLIC_LISTING_REAPPROVAL_REQUESTED" : "PUBLIC_LISTING_CONSENT_SUBMITTED",
            before: existing ? { status: existing.status, displayName: existing.displayName } : null,
            after: { status: profile.status, displayName: profile.displayName, consentAt: profile.consentAt },
          },
        });
        return { profile: { status: profile.status, displayName: profile.displayName } };
      }, { isolationLevel: "Serializable" });
    },

    async withdrawListing({ partnerId, userId }) {
      return prismaClient.$transaction(async tx => {
        const membership = await tx.transportPartnerMember.findFirst({
          where: { partnerId, userId, role: "OWNER", isActive: true, user: { role: { not: "ADMIN" } } },
          include: { partner: { include: { publicProfile: true } } },
        });
        if (!membership?.partner.publicProfile) return { notFound: true };
        const current = membership.partner.publicProfile;
        if (current.status === "WITHDRAWN") return { replay: true, status: current.status };
        const updated = await tx.transportPartnerPublicProfile.update({
          where: { id: current.id },
          data: { status: "WITHDRAWN", consentAt: null, reviewedByUserId: null, reviewedAt: null, reviewReason: null },
        });
        await tx.operationalAuditEvent.create({
          data: { actorUserId: userId, entityType: "TRANSPORT_PARTNER_PUBLIC_PROFILE", entityId: current.id,
            action: "PUBLIC_LISTING_CONSENT_WITHDRAWN", before: { status: current.status }, after: { status: updated.status } },
        });
        return { status: updated.status };
      }, { isolationLevel: "Serializable" });
    },

    async listReviewQueue() {
      return prismaClient.transportPartnerPublicProfile.findMany({
        where: { status: "REQUESTED", consentAt: { not: null }, partner: { status: "ACTIVE", verificationStatus: "VERIFIED" } },
        orderBy: { updatedAt: "asc" },
        select: { id: true, partnerId: true, displayName: true, description: true, logoUrl: true, websiteUrl: true, consentAt: true, updatedAt: true,
          partner: { select: { displayName: true, status: true, verificationStatus: true } } },
      });
    },

    async reviewListing({ partnerId, actorUserId, decision, reason }) {
      return prismaClient.$transaction(async tx => {
        const current = await tx.transportPartnerPublicProfile.findUnique({
          where: { partnerId }, include: { partner: { select: { status: true, verificationStatus: true } } },
        });
        if (!current) return { notFound: true };
        if (current.status !== "REQUESTED" || !current.consentAt) return { conflict: true };
        if (decision === "APPROVED" && (current.partner.status !== "ACTIVE" || current.partner.verificationStatus !== "VERIFIED")) return { ineligible: true };
        const updated = await tx.transportPartnerPublicProfile.update({
          where: { partnerId },
          data: { status: decision, reviewedByUserId: actorUserId, reviewedAt: clock(), reviewReason: reason },
        });
        await tx.operationalAuditEvent.create({
          data: { actorUserId, entityType: "TRANSPORT_PARTNER_PUBLIC_PROFILE", entityId: current.id,
            action: decision === "APPROVED" ? "PUBLIC_LISTING_APPROVED" : "PUBLIC_LISTING_REJECTED",
            reason, before: { status: current.status }, after: { status: updated.status } },
        });
        return { profile: { status: updated.status, displayName: updated.displayName } };
      }, { isolationLevel: "Serializable" });
    },
  };
}
