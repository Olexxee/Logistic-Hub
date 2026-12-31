import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";
import { rateFitsPackage } from "../platform-route-pricing/platform-route-tariff-assessment.service.js";
import { isSupportedPackageCategory } from "../../shared/domain/package-categories.js";

function effectiveWindow(now) {
  return { AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }] };
}

function feeView(rule, scope, now) {
  if (!rule) return { status: "MISSING", blocker: "REQUIRES_OPERATIONAL_PRICING" };
  const effective = rule.effectiveFrom <= now && (!rule.effectiveUntil || rule.effectiveUntil > now);
  const status = effective ? "READY" : rule.effectiveFrom > now ? "NOT_YET_EFFECTIVE" : "EXPIRED";
  return {
    status,
    ...(effective ? {} : { blocker: "REQUIRES_OPERATIONAL_PRICING" }),
    ruleId: rule.id,
    version: rule.version,
    scope,
    fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor.toString(),
    effectiveFrom: rule.effectiveFrom,
    effectiveUntil: rule.effectiveUntil,
  };
}

function packageView(pkg, index) {
  return {
    sequence: index + 1,
    packageId: pkg.id,
    category: pkg.packageCategory,
    weightGrams: pkg.weightGrams,
    dimensionsMm: { length: pkg.lengthMm ?? null, width: pkg.widthMm ?? null, height: pkg.heightMm ?? null },
  };
}

export function createParcelCommercialReadinessService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    async assessBooking({ bookingId }) {
      const now = clock();
      return prismaClient.$transaction(async tx => {
        const booking = await tx.parcelBooking.findUnique({
          where: { id: bookingId },
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        });
        if (!booking) return { notFound: true };

        const originServiceZoneId = booking.pickupServiceZoneId;
        const destinationServiceZoneId = booking.destinationServiceZoneId;
        const canonicalIds = [booking.pickupStateId, booking.pickupLgaId, booking.destinationStateId, booking.destinationLgaId];
        const canonicalCount = canonicalIds.filter(value => typeof value === "string" && value.trim()).length;
        let geographicResolution = null;
        let routeStatus = "RESOLVED";
        let rateLocator = { originServiceZoneId, destinationServiceZoneId };

        if (canonicalCount > 0 && canonicalCount !== 4) {
          routeStatus = "CANONICAL_ENDPOINTS_INCOMPLETE";
        } else if (canonicalCount === 4) {
          geographicResolution = await resolveGeographicCorridor({
            tx, serviceType: "PARCEL_DELIVERY",
            originStateId: booking.pickupStateId, originLgaId: booking.pickupLgaId,
            destinationStateId: booking.destinationStateId, destinationLgaId: booking.destinationLgaId,
            now,
          });
          routeStatus = geographicResolution.status;
          if (routeStatus === "RESOLVED") {
            const originAllowed = geographicResolution.endpointServiceAvailability.originServiceZoneIds.includes(originServiceZoneId);
            const destinationAllowed = geographicResolution.endpointServiceAvailability.destinationServiceZoneIds.includes(destinationServiceZoneId);
            if (!originAllowed || !destinationAllowed) routeStatus = "BOOKING_SERVICE_ZONE_MISMATCH";
            else rateLocator = { geographicCorridorId: geographicResolution.corridor.id };
          }
        }

        const [scopedRules, globalRules, activeVerifiedPartners, activeAgreements, activeRateCards] = await Promise.all([
          tx.pricingRule.findMany({
            where: { serviceType: "PARCEL_DELIVERY", isActive: true, currency: booking.currency,
              serviceZoneId: originServiceZoneId },
            orderBy: { version: "desc" },
          }),
          tx.pricingRule.findMany({
            where: { serviceType: "PARCEL_DELIVERY", isActive: true, currency: booking.currency,
              serviceZoneId: null },
            orderBy: { version: "desc" },
          }),
          tx.transportPartner.count({ where: { status: "ACTIVE", verificationStatus: "VERIFIED" } }),
          tx.partnerAgreement.count({
            where: { status: "ACTIVE", currency: booking.currency, effectiveFrom: { lte: now },
              ...effectiveWindow(now), partner: { status: "ACTIVE", verificationStatus: "VERIFIED" } },
          }),
          tx.partnerRateCard.count({
            where: { status: "ACTIVE", currency: booking.currency, effectiveFrom: { lte: now },
              ...effectiveWindow(now), agreement: { status: "ACTIVE", currency: booking.currency,
                effectiveFrom: { lte: now }, ...effectiveWindow(now),
                partner: { status: "ACTIVE", verificationStatus: "VERIFIED" } } },
          }),
        ]);
        const isEffective = rule => rule.effectiveFrom <= now && (!rule.effectiveUntil || rule.effectiveUntil > now);
        const nearestFuture = rules => rules.filter(rule => rule.effectiveFrom > now)
          .sort((a, b) => a.effectiveFrom - b.effectiveFrom)[0] ?? null;
        const scopedRule = scopedRules.find(isEffective) ?? nearestFuture(scopedRules);
        const globalRule = globalRules.find(isEffective) ?? nearestFuture(globalRules);
        const connectionFee = scopedRules.some(isEffective) ? feeView(scopedRules.find(isEffective), "ORIGIN_SERVICE_ZONE", now)
          : globalRules.some(isEffective) ? feeView(globalRules.find(isEffective), "GLOBAL_FALLBACK", now)
            : scopedRule ? feeView(scopedRule, "ORIGIN_SERVICE_ZONE", now)
              : feeView(globalRule, "GLOBAL_FALLBACK", now);

        let eligibleRates = [];
        let activeRateCardCount = 0;
        if (routeStatus === "RESOLVED" && booking.parcelPackages.length) {
          const categories = [...new Set(booking.parcelPackages.map(pkg => pkg.packageCategory?.trim()).filter(Boolean))];
          if (categories.length) {
            eligibleRates = await tx.partnerRate.findMany({
              where: {
                ...rateLocator,
                serviceType: "PARCEL_DELIVERY",
                isActive: true,
                parcelCategory: { in: categories },
                rateCard: {
                  status: "ACTIVE", currency: booking.currency, effectiveFrom: { lte: now },
                  ...effectiveWindow(now),
                  agreement: {
                    status: "ACTIVE", currency: booking.currency, effectiveFrom: { lte: now },
                    ...effectiveWindow(now),
                    partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
                  },
                },
              },
              include: { rateCard: { include: { agreement: { select: { id: true, partnerId: true } } } } },
              orderBy: [{ rateCardId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            });
            activeRateCardCount = new Set(eligibleRates.map(rate => rate.rateCardId)).size;
          }
        }

        const cardGroups = new Map();
        for (const rate of eligibleRates) {
          const group = cardGroups.get(rate.rateCardId) ?? [];
          group.push(rate);
          cardGroups.set(rate.rateCardId, group);
        }
        const packageCoverage = booking.parcelPackages.map((pkg, index) => {
          const cardMatches = [...cardGroups.entries()].map(([rateCardId, rates]) => ({
            rateCardId,
            count: rates.filter(rate => rate.parcelCategory === pkg.packageCategory?.trim()
              && rateFitsPackage(rate, pkg)).length,
          }));
          const coveringRateCardCount = cardMatches.filter(item => item.count === 1).length;
          const ambiguousRateCardCount = cardMatches.filter(item => item.count > 1).length;
          const matchingRateCount = cardMatches.reduce((sum, item) => sum + item.count, 0);
          const unsupportedCategory = !isSupportedPackageCategory(pkg.packageCategory);
          const requiresMeasurement = !Number.isInteger(pkg.weightGrams) || pkg.weightGrams <= 0;
          return {
            ...packageView(pkg, index),
            status: unsupportedCategory ? "UNSUPPORTED_CATEGORY"
              : requiresMeasurement ? "REQUIRES_MEASUREMENT"
                : coveringRateCardCount > 0 ? "COVERED" : ambiguousRateCardCount > 0 ? "AMBIGUOUS" : "MISSING",
            blocker: unsupportedCategory ? "UNSUPPORTED_PACKAGE_CATEGORY"
              : requiresMeasurement ? "PACKAGE_WEIGHT_REQUIRED"
                : coveringRateCardCount > 0 ? null : ambiguousRateCardCount > 0 ? "AMBIGUOUS_PACKAGE_RATE" : "NO_MATCHING_PARTNER_RATE",
            matchingRateCount,
            coveringRateCardCount,
            ambiguousRateCardCount,
          };
        });
        const completeCards = [...cardGroups.entries()].filter(([, rates]) => booking.parcelPackages.every(pkg =>
          rates.filter(rate => rate.parcelCategory === pkg.packageCategory?.trim() && rateFitsPackage(rate, pkg)).length === 1));
        const partnerCoverage = {
          status: routeStatus !== "RESOLVED" ? "BLOCKED_BY_ROUTE"
            : !booking.parcelPackages.length ? "REQUIRES_PACKAGES"
            : completeCards.length ? "READY" : "NO_COVERAGE",
          blocker: routeStatus !== "RESOLVED" ? routeStatus
            : !booking.parcelPackages.length ? "PACKAGE_DETAILS_REQUIRED"
            : completeCards.length ? null : "NO_COVERAGE",
          activeVerifiedPartnerCount: activeVerifiedPartners,
          activeAgreementCount: activeAgreements,
          activeRateCardCount: activeRateCards,
          matchingPartnerCount: new Set(eligibleRates.map(rate => rate.rateCard.agreement.partnerId)).size,
          matchingAgreementCount: new Set(eligibleRates.map(rate => rate.rateCard.agreement.id)).size,
          matchingRateCardCount: activeRateCardCount,
          matchingRateCount: eligibleRates.length,
          completeRateCardCount: completeCards.length,
          packageCoverage,
        };

        const prerequisites = {
          partnerOnboarding: { status: activeVerifiedPartners > 0 ? "READY" : "NO_VERIFIED_PARTNER", activeVerifiedPartnerCount: activeVerifiedPartners },
          activeAgreement: { status: activeAgreements > 0 ? "READY" : "NO_ACTIVE_AGREEMENT", activeAgreementCount: activeAgreements },
          activeRateCard: { status: activeRateCards > 0 ? "READY" : "NO_ACTIVE_RATE_CARD", activeRateCardCount: activeRateCards },
          routeRateCoverage: { status: partnerCoverage.status, blocker: partnerCoverage.blocker,
            matchingPartnerCount: partnerCoverage.matchingPartnerCount,
            matchingAgreementCount: partnerCoverage.matchingAgreementCount,
            matchingRateCardCount: partnerCoverage.matchingRateCardCount,
            matchingRateCount: partnerCoverage.matchingRateCount,
            completeRateCardCount: partnerCoverage.completeRateCardCount,
            packageCoverage: partnerCoverage.packageCoverage },
        };
        const ready = connectionFee.status === "READY" && routeStatus === "RESOLVED"
          && prerequisites.partnerOnboarding.status === "READY"
          && prerequisites.activeAgreement.status === "READY"
          && prerequisites.activeRateCard.status === "READY"
          && prerequisites.routeRateCoverage.status === "READY";
        return {
          booking: { id: booking.id, publicReference: booking.publicReference, status: booking.status, currency: booking.currency },
          assessedAt: now.toISOString(),
          route: { status: routeStatus, originServiceZoneId, destinationServiceZoneId, geographicResolution },
          platformConnectionFee: connectionFee,
          partnerPrerequisites: prerequisites,
          partnerCoverage,
          readiness: ready ? "READY" : "BLOCKED",
        };
      });
    },
  };
}
