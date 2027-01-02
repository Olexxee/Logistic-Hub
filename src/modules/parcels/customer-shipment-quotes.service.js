import { randomUUID } from "node:crypto";
import { resolveDeliveryRoute } from "../delivery-legs/delivery-route-planner.js";
import { createMultiLegPlan } from "../delivery-legs/delivery-plan.service.js";
import { ConflictError } from "../../shared/http/app-error.js";
import {
  resolveParcelServiceZonesByCoordinates,
  resolveParcelServiceZonesByAdministrativeIdentity,
} from "../geography/parcel-service-zone-resolution.js";
import { assessPlatformRouteTariffs, rateFitsPackage } from "../platform-route-pricing/platform-route-tariff-assessment.service.js";
import { assessEndToEndPartnerRates } from "../partner-pricing/end-to-end-partner-rate-assessment.service.js";
import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";
import { assessPlatformOperationalTariffs } from "../platform-operational-pricing/platform-operational-tariff-assessment.service.js";
import { buildOperationalTripRouteSnapshot, validateOperationalTripQuote } from "../partner-pricing/operational-trip-pricing.service.js";
import { customerQuoteView } from "./customer-shipment-quotes.view.js";
import { validateParcelHandoffHubEligibility } from "./parcel-handoff-eligibility.js";

function conflict(code, message) {
  return { conflict: { code, message } };
}

export function routeSnapshotFor(booking, route) {
  return {
    routeMode: route.routeMode,
    ...(route.senderHandoffMode ? { senderHandoffMode: route.senderHandoffMode, senderHubPointId: route.senderHubPointId } : {}),
    ...(route.recipientHandoffMode ? { recipientHandoffMode: route.recipientHandoffMode, recipientHubPointId: route.recipientHubPointId } : {}),
    origin: route.origin,
    destination: route.destination,
    originHub: route.originHub,
    destinationHub: route.destinationHub,
    legs: route.legs.map(leg => ({
      sequence: leg.sequence,
      type: leg.type,
      originServiceZoneId: leg.originServiceZoneId,
      destinationServiceZoneId: leg.destinationServiceZoneId,
      originHubPointId: leg.originHubPointId ?? null,
      destinationHubPointId: leg.destinationHubPointId ?? null,
      origin: { latitude: Number(leg.originLatitude), longitude: Number(leg.originLongitude) },
      destination: { latitude: Number(leg.destinationLatitude), longitude: Number(leg.destinationLongitude) },
    })),
    routePlanVersion: ["HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode) ? 3
      : ["HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED"].includes(route.routeMode) ? 2 : 1,
  };
}

function packageFacts(booking) {
  return (booking.parcelPackages ?? []).map(pkg => ({
    id: pkg.id,
    externalPackageRef: pkg.externalPackageRef,
    packageCategory: pkg.packageCategory,
    weightGrams: pkg.weightGrams,
    lengthMm: pkg.lengthMm,
    widthMm: pkg.widthMm,
    heightMm: pkg.heightMm,
  }));
}


function customerOperationalLegBreakdown(legs) {
  return legs.map(leg => ({
    sequence: leg.sequence,
    type: leg.type,
    packages: leg.packages.map(pkg => ({
      packageSequence: pkg.packageSequence,
      packageCategory: pkg.packageCategory,
      weightGrams: pkg.weightGrams,
      customerChargeMinor: pkg.tariff.customerChargeMinor,
      platformChargeMinor: pkg.tariff.platformChargeMinor,
    })),
  }));
}

function operationalAssessmentSignature(assessment) {
  if (!assessment) return null;
  const routeSnapshot = assessment.routeSnapshot && typeof assessment.routeSnapshot === "object"
    ? { ...assessment.routeSnapshot }
    : assessment.routeSnapshot;
  if (routeSnapshot?.geographicResolution && typeof routeSnapshot.geographicResolution === "object") {
    routeSnapshot.geographicResolution = Object.fromEntries(
      Object.entries(routeSnapshot.geographicResolution).filter(([key]) => key !== "resolvedAt"),
    );
  }
  return {
    routeSnapshot,
    currency: assessment.currency,
    legs: assessment.legs,
    handling: assessment.handling,
    totals: assessment.totals,
  };
}

function stableSnapshotValue(value) {
  if (Array.isArray(value)) return value.map(stableSnapshotValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, stableSnapshotValue(value[key])]),
    );
  }
  return value;
}

function sameSnapshot(left, right) {
  return JSON.stringify(stableSnapshotValue(left)) === JSON.stringify(stableSnapshotValue(right));
}

function sameGeographicResolution(left, right) {
  if (!left || !right) return false;
  const leftPolicy = Object.fromEntries(Object.entries(left).filter(([key]) => key !== "resolvedAt"));
  const rightPolicy = Object.fromEntries(Object.entries(right).filter(([key]) => key !== "resolvedAt"));
  return sameSnapshot(leftPolicy, rightPolicy);
}

async function serializable(prismaClient, work) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(work, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

function customerQuoteAssessmentView(assessment) {
  if (!assessment || typeof assessment !== "object") return null;
  return {
    ...(assessment.assessmentGroupId ? { assessmentGroupId: assessment.assessmentGroupId } : {}),
    status: assessment.status === "DECLARED" ? "QUOTED" : assessment.status,
    ...(assessment.source ? { source: assessment.source } : {}),
    ...(assessment.routeMode ? { routeMode: assessment.routeMode } : {}),
    ...(Number.isInteger(assessment.packageCount) ? { packageCount: assessment.packageCount } : {}),
    ...(assessment.estimatedTransitMinutes !== undefined ? { estimatedTransitMinutes: assessment.estimatedTransitMinutes } : {}),
    ...(assessment.reason ? { reason: assessment.reason } : {}),
    ...(assessment.assessedAt ? { assessedAt: assessment.assessedAt instanceof Date ? assessment.assessedAt.toISOString() : String(assessment.assessedAt) } : {}),
  };
}

function customerHubView(hub) {
  return hub ? { id: hub.id, name: hub.name } : null;
}

function customerDeliveryPlanView(plan) {
  if (!plan) return null;
  return {
    routeMode: plan.routeMode,
    originHub: customerHubView(plan.originHub),
    destinationHub: customerHubView(plan.destinationHub),
    legs: (plan.legs ?? []).map(leg => ({
      id: leg.id,
      sequence: leg.sequence,
      type: leg.type,
      status: leg.status,
      originServiceZoneId: leg.originServiceZoneId,
      destinationServiceZoneId: leg.destinationServiceZoneId,
      originHubPointId: leg.originHubPointId ?? null,
      destinationHubPointId: leg.destinationHubPointId ?? null,
    })),
  };
}

async function validateParcelHandoffSelection(tx, booking, packages, now) {
  const senderHandoffMode = booking.senderHandoffMode ?? "ADDRESS_PICKUP";
  const recipientHandoffMode = booking.recipientHandoffMode ?? "DOORSTEP_DELIVERY";
  if (senderHandoffMode !== "HUB_DROP_OFF" && recipientHandoffMode !== "HUB_COLLECTION") return null;
  if (!booking.pickupStateId || !booking.pickupLgaId
    || !booking.destinationStateId || !booking.destinationLgaId) {
    throw new ConflictError("Hub handoff requires complete canonical State/LGA endpoints.", "PARCEL_HANDOFF_GEOGRAPHY_REQUIRED");
  }
  const [zones, lgas] = await Promise.all([
    tx.serviceZone.findMany({
      where: { id: { in: [booking.pickupServiceZoneId, booking.destinationServiceZoneId] } },
      select: {
        id: true, stateId: true, state: { select: { id: true } },
        lga: { select: { id: true } },
        lgaAssociations: { select: { stateId: true, lgaId: true } },
      },
    }),
    tx.lGA.findMany({
      where: { id: { in: [booking.pickupLgaId, booking.destinationLgaId] } },
      select: { id: true, stateId: true },
    }),
  ]);
  const pickupZone = zones.find(zone => zone.id === booking.pickupServiceZoneId);
  const destinationZone = zones.find(zone => zone.id === booking.destinationServiceZoneId);
  const pickupAdministrativeLocation = lgas.find(lga => lga.id === booking.pickupLgaId);
  const destinationAdministrativeLocation = lgas.find(lga => lga.id === booking.destinationLgaId);
  if (!pickupZone || !destinationZone || !pickupAdministrativeLocation || !destinationAdministrativeLocation
    || pickupAdministrativeLocation.stateId !== booking.pickupStateId
    || destinationAdministrativeLocation.stateId !== booking.destinationStateId) {
    throw new ConflictError("The booking's canonical endpoint or service-zone records are no longer valid.", "PARCEL_HANDOFF_GEOGRAPHY_INVALID");
  }
  return validateParcelHandoffHubEligibility({
    tx, senderHandoffMode, senderHubPointId: booking.senderHubPointId ?? null,
    recipientHandoffMode, recipientHubPointId: booking.recipientHubPointId ?? null,
    pickupZone, destinationZone, pickupAdministrativeLocation, destinationAdministrativeLocation,
    packages, now,
  });
}

async function persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId) {
  const latestQuoteAssessment = customerQuoteAssessmentView({ ...assessment, assessmentGroupId });
  const currentSnapshot = booking.pricingSnapshot && typeof booking.pricingSnapshot === "object" && !Array.isArray(booking.pricingSnapshot)
    ? booking.pricingSnapshot
    : {};
  const changed = await tx.parcelBooking.updateMany({
    where: { id: booking.id, senderId: userId, status: "DRAFT" },
    data: {
      pricingSnapshot: { ...currentSnapshot, latestQuoteAssessment },
      updatedAt: new Date(Math.max(now.getTime(), (booking.updatedAt ? new Date(booking.updatedAt).getTime() : now.getTime()) + 1)),
    },
  });
  return changed.count === 1;
}

export function createCustomerShipmentQuotesService({
  prismaClient,
  clock = () => new Date(),
  resolveZones = async (tx, input) => {
    const booking = input.booking;
    if (booking?.pickupStateId && booking?.pickupLgaId &&
        booking?.destinationStateId && booking?.destinationLgaId) {
      return resolveParcelServiceZonesByAdministrativeIdentity(tx, {
        pickupStateId: booking.pickupStateId,
        pickupLgaId: booking.pickupLgaId,
        destinationStateId: booking.destinationStateId,
        destinationLgaId: booking.destinationLgaId,
        pickupZoneHint: input.pickupZoneHint,
        destinationZoneHint: input.destinationZoneHint,
        now: input.now,
      });
    }
    return resolveParcelServiceZonesByCoordinates(tx, input);
  },
  resolveRoute = resolveDeliveryRoute,
  assessPartnerRates = assessEndToEndPartnerRates,
  createPlan = createMultiLegPlan,
  validateOperationalTrip = validateOperationalTripQuote,
}) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async createQuote({ bookingId, userId, expiresInMinutes = 15 }) {
      const now = clock();
      const expiresAt = new Date(now.getTime() + expiresInMinutes * 60_000);
      const assessmentGroupId = randomUUID();
      return serializable(prismaClient, async tx => {
        const booking = await tx.parcelBooking.findUnique({
          where: { id: bookingId },
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        });
        if (!booking) return { notFound: true };
        if (booking.senderId !== userId) return { forbidden: true };
        if (booking.status !== "DRAFT") return conflict("BOOKING_NOT_QUOTABLE", "A quote can only be requested for a draft booking.");

        const packages = packageFacts(booking);
        if (!packages.length) return conflict("PACKAGE_FACTS_REQUIRED", "Package facts are required before a delivery quote can be assessed.");

        const resolvedZones = await resolveZones(tx, {
          booking,
          pickup: { latitude: Number(booking.pickupLatitude), longitude: Number(booking.pickupLongitude) },
          destination: { latitude: Number(booking.destinationLatitude), longitude: Number(booking.destinationLongitude) },
          pickupZoneHint: booking.pickupServiceZoneId,
          destinationZoneHint: booking.destinationServiceZoneId,
          now,
        });

        const lock = await tx.parcelBooking.updateMany({
          where: { id: booking.id, senderId: userId, status: "DRAFT" },
          data: { updatedAt: now },
        });
        if (lock.count !== 1) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");

        // A fresh assessment invalidates every outstanding option, even when
        // the new assessment cannot produce a selectable quote. This is inside
        // the same serializable transaction, so a failed assessment rolls back
        // the supersession together with the booking assessment update.
        await tx.shipmentQuote.updateMany({
          where: { parcelBookingId: booking.id, status: "OFFERED" },
          data: { status: "SUPERSEDED" },
        });

        await validateParcelHandoffSelection(tx, booking, packages, now);
        const route = await resolveRoute({ tx, booking: { ...booking, ...resolvedZones, packages } });
        const routeSnapshot = routeSnapshotFor(booking, route);
        let assessment;
        let candidate;
        let candidates = [];
        if (["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode)) {
          const canonicalFields = [
            booking.pickupStateId, booking.pickupLgaId,
            booking.destinationStateId, booking.destinationLgaId,
          ];
          const canonicalFieldCount = canonicalFields.filter(value => typeof value === "string" && value.trim()).length;
          if (canonicalFieldCount > 0 && canonicalFieldCount !== 4) {
            const unavailableAssessment = {
              status: "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE",
              routeMode: route.routeMode, packageCount: packages.length,
              reason: "Canonical hub-assisted pricing requires all four persisted State/LGA endpoint identifiers; legacy tariff fallback is prohibited.",
              assessedAt: now.toISOString(),
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, unavailableAssessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment: unavailableAssessment, quote: null };
          }
          if (["HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode) && canonicalFieldCount !== 4) {
            const unavailableAssessment = {
              status: "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE", routeMode: route.routeMode,
              packageCount: packages.length,
              reason: "Cross-State sender hub drop-off requires complete canonical State/LGA endpoints for directed corridor pricing.",
              assessedAt: now.toISOString(),
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, unavailableAssessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment: unavailableAssessment, quote: null };
          }
          const localCollection = route.routeMode === "HUB_COLLECTION_DIRECT";
          const sameLgaLocalDropOff = route.routeMode === "HUB_DROP_OFF_DIRECT"
            && booking.pickupLgaId === booking.destinationLgaId;
          const geographicRequest = (localCollection || sameLgaLocalDropOff) ? null : canonicalFieldCount === 4 ? {
            pickupStateId: booking.pickupStateId,
            pickupLgaId: booking.pickupLgaId,
            destinationStateId: booking.destinationStateId,
            destinationLgaId: booking.destinationLgaId,
          } : null;
          const operational = await assessPlatformOperationalTariffs({
            tx, route, packages, currency: booking.currency, now, handlingOperations: [],
            ...(geographicRequest ? { geographicRequest } : {}),
          });
          if (operational.status !== "QUOTED") {
            const unavailableAssessment = {
              status: operational.status,
              routeMode: route.routeMode,
              packageCount: packages.length,
              reason: operational.reason,
              assessedAt: operational.assessedAt,
              handling: operational.handling,
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, unavailableAssessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment: unavailableAssessment, quote: null };
          }
          candidate = {
            source: "PLATFORM_OPERATIONAL_TARIFF",
            partnerAgreementId: null,
            partnerRateId: null,
            currency: booking.currency,
            transportChargeMinor: BigInt(operational.totals.customerChargeMinor),
            platformChargeMinor: BigInt(operational.totals.platformChargeMinor),
            totalCustomerChargeMinor: BigInt(operational.totals.totalCustomerChargeMinor),
            estimatedTransitMinutes: null,
            packageRateSnapshot: operational.legs,
            routeSnapshot: operational.routeSnapshot,
            expiresAt,
            inputSnapshot: {
              source: "PLATFORM_OPERATIONAL_TARIFF",
              routeSnapshot: operational.routeSnapshot,
              operationalTariffAssessment: operational,
              executionReadiness: operational.executionReadiness,
            },
          };
          assessment = {
            status: "QUOTED",
            source: "PLATFORM_OPERATIONAL_TARIFF",
            operationalPlanStatus: "PRICED_AWAITING_EXECUTION_REVIEW",
            routeMode: route.routeMode,
            packageCount: packages.length,
            assessedAt: operational.assessedAt,
            executionReadiness: operational.executionReadiness,
          };
        } else if (route.routeMode === "LOCAL_DIRECT") {
          const canonicalIdentity = [
            booking.pickupStateId,
            booking.pickupLgaId,
            booking.destinationStateId,
            booking.destinationLgaId,
          ];
          const canonicalIdentityCount = canonicalIdentity.filter(value => typeof value === "string" && value.trim()).length;
          if (canonicalIdentityCount > 0 && canonicalIdentityCount !== 4) {
            assessment = {
              status: "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE",
              routeMode: route.routeMode,
              packageCount: packages.length,
              reason: "Canonical booking endpoints must contain both State/LGA pairs. Legacy tariff lookup is not permitted for a partially identified booking.",
              routeSnapshot,
              assessedAt: now.toISOString(),
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment, quote: null };
          }

          const canonical = canonicalIdentityCount === 4;
          const result = await assessPlatformRouteTariffs({
            tx,
            ...(canonical ? {
              originStateId: booking.pickupStateId,
              originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId,
              destinationLgaId: booking.destinationLgaId,
            } : {
              originServiceZoneId: booking.pickupServiceZoneId,
              destinationServiceZoneId: booking.destinationServiceZoneId,
            }),
            packages,
            currency: booking.currency,
            now,
            routeSnapshot,
            expiresAt,
          });
          assessment = { ...result.assessment, routeMode: route.routeMode };
          if (result.status !== "QUOTED") {
            assessment = { ...assessment, status: result.status };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment, quote: null };
          }
          const option = result.options[0];
          const pricedRouteSnapshot = option.routeSnapshot ?? routeSnapshot;
          const pricingSource = canonical ? "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR" : "PLATFORM_ROUTE_RATE";
          candidate = {
            source: pricingSource,
            partnerAgreementId: null,
            partnerRateId: null,
            currency: option.currency,
            transportChargeMinor: option.logisticsCost,
            platformChargeMinor: option.platformCharge,
            totalCustomerChargeMinor: option.customerCharge,
            estimatedTransitMinutes: option.estimatedTransitMinutes,
            packageRateSnapshot: option.rateSnapshot,
            routeSnapshot: pricedRouteSnapshot,
            expiresAt,
            inputSnapshot: {
              source: pricingSource,
              routeSnapshot: pricedRouteSnapshot,
              ...(canonical ? { geographicResolution: result.assessment.geographicResolution } : {}),
              driverPayoutMinor: option.driverPayout.toString(),
              packageRateSnapshot: option.rateSnapshot,
              assessmentSnapshot: assessment,
            },
          };
        } else {
          const partnerEndpointIds = [
            booking.pickupStateId,
            booking.pickupLgaId,
            booking.destinationStateId,
            booking.destinationLgaId,
          ];
          const partnerCanonicalCount = partnerEndpointIds.filter(value => typeof value === "string" && value.trim()).length;
          if (partnerCanonicalCount > 0 && partnerCanonicalCount !== 4) {
            assessment = {
              status: "BOOKING_ENDPOINT_GEOGRAPHY_INCOMPLETE",
              routeMode: route.routeMode,
              packageCount: packages.length,
              reason: "Canonical partner pricing requires both persisted State/LGA endpoint pairs. Legacy zone-pair rates are not used for partially identified bookings.",
              routeSnapshot,
              assessedAt: now.toISOString(),
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment, quote: null };
          }
          const partnerCanonical = partnerCanonicalCount === 4;
          const result = await assessPartnerRates({
            tx,
            originServiceZoneId: booking.pickupServiceZoneId,
            destinationServiceZoneId: booking.destinationServiceZoneId,
            ...(partnerCanonical ? {
              originStateId: booking.pickupStateId,
              originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId,
              destinationLgaId: booking.destinationLgaId,
            } : {}),
            packages,
            currency: booking.currency,
            now,
          });
          if (result.status !== "QUOTED") {
            assessment = {
              status: result.status,
              routeMode: route.routeMode,
              packageCount: packages.length,
              reason: result.reason,
              routeSnapshot,
              assessedAt: now.toISOString(),
            };
            const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
            if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
            return { assessment, quote: null };
          }
          candidates = result.options.map(selected => ({
            source: "PARTNER_RATE_CARD",
            partnerAgreementId: selected.agreementId,
            partnerRateId: selected.partnerRateId,
            currency: booking.currency,
            transportChargeMinor: selected.transportChargeMinor,
            platformChargeMinor: selected.platformChargeMinor,
            totalCustomerChargeMinor: selected.totalCustomerChargeMinor,
            estimatedTransitMinutes: selected.estimatedTransitMinutes,
            packageRateSnapshot: selected.packageRateSnapshot,
            routeSnapshot,
            expiresAt,
            inputSnapshot: {
              source: "PARTNER_RATE_CARD",
              routeSnapshot,
              partnerId: selected.partnerId,
              partnerName: selected.partnerName,
              partnerRateCardId: selected.rateCardId,
              partnerRateCardVersion: selected.rateCardVersion,
              partnerRateSnapshots: selected.packageRateSnapshot,
              pricingRuleId: result.pricingRuleId,
              pricingRuleVersion: result.pricingRuleVersion,
              ...(selected.geographicResolution ? { geographicResolution: selected.geographicResolution } : {}),
            },
          }));
          assessment = {
            status: "DECLARED",
            source: "PARTNER_RATE_CARD",
            operationalPlanStatus: "FULLY_PRICED",
            routeMode: route.routeMode,
            packageCount: packages.length,
            routeSnapshot,
            assessedAt: now.toISOString(),
          };
        }

        if (!candidates.length && candidate) candidates = [candidate];
        if (!candidates.length) {
          assessment = {
            status: "UNAVAILABLE",
            routeMode: route.routeMode,
            packageCount: packages.length,
            reason: "NO_ELIGIBLE_OPTIONS",
            routeSnapshot,
            assessedAt: now.toISOString(),
          };
          const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
          if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");
          return { assessment, assessmentGroupId, options: [], quote: null };
        }

        const persisted = await persistLatestCustomerAssessment(tx, booking, userId, assessment, now, assessmentGroupId);
        if (!persisted) return conflict("BOOKING_NOT_QUOTABLE", "The booking changed while its quote was being assessed.");

        const previous = await tx.shipmentQuote.findFirst({
          where: { parcelBookingId: booking.id },
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const options = [];
        let nextVersion = (previous?.version ?? 0) + 1;
        for (const optionCandidate of candidates) {
          const transport = optionCandidate.transportChargeMinor;
          const platform = optionCandidate.platformChargeMinor;
          const total = optionCandidate.totalCustomerChargeMinor;
          const quote = await tx.shipmentQuote.create({
            data: {
              parcelBookingId: booking.id,
              version: nextVersion++,
              assessmentGroupId,
              status: "OFFERED",
              partnerAgreementId: optionCandidate.partnerAgreementId,
              partnerRateId: optionCandidate.partnerRateId,
              currency: optionCandidate.currency,
              transportChargeMinor: transport,
              collectionChargeMinor: 0n,
              hubHandlingChargeMinor: 0n,
              destinationDeliveryChargeMinor: 0n,
              platformChargeMinor: platform,
              otherChargesMinor: 0n,
              totalCustomerChargeMinor: total,
              chargeBreakdown: {
                transportChargeMinor: transport.toString(),
                collectionChargeMinor: "0",
                hubHandlingChargeMinor: "0",
                destinationDeliveryChargeMinor: "0",
                platformChargeMinor: platform.toString(),
                otherChargesMinor: "0",
                estimatedTransitMinutes: optionCandidate.estimatedTransitMinutes,
                ...(optionCandidate.source === "PLATFORM_OPERATIONAL_TARIFF"
                  ? { operationalLegCharges: customerOperationalLegBreakdown(optionCandidate.packageRateSnapshot) }
                  : {}),
              },
              inputSnapshot: {
                ...optionCandidate.inputSnapshot,
                routeSnapshot: optionCandidate.routeSnapshot,
                assessmentSnapshot: assessment,
                assessmentGroupId,
              },
              expiresAt,
            },
          });
          options.push(customerQuoteView(quote));
        }
        return {
          assessment: {
            status: "QUOTED",
            source: candidates[0].source,
            routeMode: route.routeMode,
            packageCount: packages.length,
            optionCount: options.length,
            assessedAt: now.toISOString(),
          },
          assessmentGroupId,
          options,
          // Compatibility alias for clients that still consume a single quote.
          quote: options[0] ?? null,
        };
      });
    },
    async listQuotes({ bookingId, userId, role }) {
      const booking = await prismaClient.parcelBooking.findUnique({
        where: { id: bookingId },
        select: { id: true, senderId: true, pricingSnapshot: true },
      });
      if (!booking) return { notFound: true };
      if (booking.senderId !== userId && !["ADMIN", "SUPPORT"].includes(role)) return { forbidden: true };
      const quotes = await prismaClient.shipmentQuote.findMany({ where: { parcelBookingId: bookingId }, orderBy: { version: "desc" } });
      const persistedAssessment = booking.pricingSnapshot?.latestQuoteAssessment;
      const quoteAssessment = quotes[0]?.inputSnapshot?.assessmentSnapshot;
      const latestAssessment = customerQuoteAssessmentView(persistedAssessment ?? quoteAssessment);
      const currentAssessmentGroupId = latestAssessment?.assessmentGroupId ?? quotes[0]?.assessmentGroupId ?? null;
      const currentGroupQuotes = currentAssessmentGroupId
        ? quotes.filter(quote => quote.assessmentGroupId === currentAssessmentGroupId)
        : quotes.slice(0, 1);
      const currentOptions = currentGroupQuotes.map(customerQuoteView);
      return {
        items: quotes.map(customerQuoteView),
        currentAssessmentGroupId,
        currentOptions,
        latestAssessment,
      };
    },
    async rejectQuote({ bookingId, quoteId, userId }) {
      const now = clock();
      return serializable(prismaClient, async tx => {
        const quote = await tx.shipmentQuote.findFirst({ where: { id: quoteId, parcelBookingId: bookingId }, include: { parcelBooking: { select: { senderId: true } } } });
        if (!quote) return { notFound: true };
        if (quote.parcelBooking.senderId !== userId) return { forbidden: true };
        if (quote.status === "REJECTED") return { rejected: true, replay: true };
        if (quote.status !== "OFFERED") return conflict("QUOTE_NOT_REJECTABLE", "Only an offered quote can be rejected.");
        const result = await tx.shipmentQuote.updateMany({ where: { id: quoteId, status: "OFFERED", expiresAt: { gt: now } }, data: { status: "REJECTED" } });
        if (result.count !== 1) return conflict("QUOTE_NOT_ACTIVE", "The quote has expired or changed.");
        return { rejected: true, replay: false };
      });
    },
    async acceptQuote({ bookingId, quoteId, userId }) {
      const now = clock();
      return serializable(prismaClient, async tx => {
        const quote = await tx.shipmentQuote.findFirst({
          where: { id: quoteId, parcelBookingId: bookingId },
          include: { parcelBooking: { include: { parcelPackages: { orderBy: { packageSequence: "asc" } } } } },
        });
        if (!quote) return { notFound: true };
        const booking = quote.parcelBooking;
        if (booking.senderId !== userId) return { forbidden: true };
        if (quote.status === "ACCEPTED" && booking.pricingSnapshot?.quoteId === quote.id) {
          const legs = await tx.deliveryLeg.findMany({
            where: { parcelBookingId: booking.id },
            orderBy: { sequence: "asc" },
            select: {
              id: true, sequence: true, type: true, status: true,
              originServiceZoneId: true, destinationServiceZoneId: true,
              originHubPointId: true, destinationHubPointId: true,
            },
          });
          return {
            quote: customerQuoteView(quote),
            booking: {
              id: booking.id,
              publicReference: booking.publicReference,
              status: booking.status,
              paymentStatus: booking.paymentStatus,
              currency: booking.currency,
              customerPayableMinor: booking.customerPayableMinor?.toString() ?? quote.totalCustomerChargeMinor.toString(),
            },
            deliveryPlan: customerDeliveryPlanView({
              routeMode: booking.pricingSnapshot.routeSnapshot?.routeMode ?? "LOCAL_DIRECT",
              originHub: booking.pricingSnapshot.routeSnapshot?.originHub ?? null,
              destinationHub: booking.pricingSnapshot.routeSnapshot?.destinationHub ?? null,
              legs,
            }),
          };
        }
        if (booking.status !== "DRAFT") return conflict("BOOKING_NOT_QUOTABLE", "A quote can only be accepted for a draft booking.");
        if (quote.status !== "OFFERED" || quote.expiresAt <= now) {
          if (quote.status === "OFFERED") await tx.shipmentQuote.updateMany({ where: { id: quote.id, status: "OFFERED" }, data: { status: "EXPIRED" } });
          return conflict("QUOTE_NOT_ACTIVE", "This quote is no longer active. Request a fresh quote.");
        }
        if ((booking.recipientHandoffMode ?? "DOORSTEP_DELIVERY") === "HUB_COLLECTION") {
          return conflict(
            "RECIPIENT_COLLECTION_RELEASE_NOT_READY",
            "Recipient hub collection cannot be accepted until the accountless recipient authorization and release workflow is implemented. No payment or dispatch action has been taken.",
          );
        }
        const packages = packageFacts(booking);
        const resolvedZones = await resolveZones(tx, {
          booking,
          pickup: { latitude: Number(booking.pickupLatitude), longitude: Number(booking.pickupLongitude) },
          destination: { latitude: Number(booking.destinationLatitude), longitude: Number(booking.destinationLongitude) },
          pickupZoneHint: booking.pickupServiceZoneId,
          destinationZoneHint: booking.destinationServiceZoneId,
          now,
        });
        await validateParcelHandoffSelection(tx, booking, packages, now);
        const acceptedRouteMode = quote.inputSnapshot?.routeSnapshot?.routeMode;
        const route = await resolveRoute({
          tx,
          booking: { ...booking, ...resolvedZones, packages },
          ...(booking.senderHandoffMode === "HUB_DROP_OFF" || booking.recipientHandoffMode === "HUB_COLLECTION"
            ? { routeModeOverride: acceptedRouteMode, routeSnapshot: quote.inputSnapshot?.routeSnapshot } : {}),
        });
        const routeSnapshot = routeSnapshotFor(booking, route);
        const source = quote.inputSnapshot?.source;
        const canonicalPlatformQuote = source === "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR";
        // Canonical geographic resolution is revalidated separately from the
        // physical route plan. The latter must remain byte-for-byte equivalent.
        const storedRouteSnapshot = quote.inputSnapshot?.routeSnapshot;
        const canonicalOperationalQuote = source === "PLATFORM_OPERATIONAL_TARIFF";
        let comparableStoredRouteSnapshot = (canonicalPlatformQuote || canonicalOperationalQuote) && storedRouteSnapshot
          ? Object.fromEntries(Object.entries(storedRouteSnapshot).filter(([key]) => key !== "geographicResolution" && key !== "geographicRequest"))
          : storedRouteSnapshot;
        if (canonicalOperationalQuote && Array.isArray(comparableStoredRouteSnapshot?.legs)) {
          comparableStoredRouteSnapshot = {
            ...comparableStoredRouteSnapshot,
            legs: comparableStoredRouteSnapshot.legs.map(leg => {
              const { geographicEndpointId, ...physicalLeg } = leg;
              return physicalLeg;
            }),
          };
        }
        // Admin operational-trip pricing snapshots a synthetic LOCAL_DIRECT leg,
        // while customer route pricing stores the resolver's empty LOCAL_DIRECT plan.
        let currentRouteSnapshot = source === "ADMIN_OPERATIONAL_TRIP"
          ? buildOperationalTripRouteSnapshot(route)
          : routeSnapshot;

        // Admin operational-trip quotes are checked by their source-specific validator below.
        // It compares the persisted operational execution snapshot against a freshly resolved
        // route, package facts, active zones, hubs and partner agreements. Running the generic
        // customer snapshot comparison first masks those source-specific failures and compares
        // a synthetic LOCAL_DIRECT leg against the customer resolver's empty LOCAL_DIRECT plan.
        if (source !== "ADMIN_OPERATIONAL_TRIP"
          && (!storedRouteSnapshot
            || !sameSnapshot(comparableStoredRouteSnapshot, currentRouteSnapshot))) {
          return conflict("QUOTE_ROUTE_CHANGED", "The resolved delivery route changed after this quote was issued. Request a fresh quote.");
        }
        if (quote.currency !== booking.currency) {
          return conflict("QUOTE_CURRENCY_CHANGED", "The booking currency changed after this quote was issued. Request a fresh quote.");
        }

        let payoutMinor = null;
        let packageRateSnapshot;
        let operationalTariffAssessment = null;
        if (quote.inputSnapshot?.source === "PLATFORM_OPERATIONAL_TARIFF") {
          if (!["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode)) {
            return conflict("QUOTE_ROUTE_CHANGED", "The resolved platform-operational route is no longer supported. Request a fresh quote.");
          }
          const storedGeographicRequest = quote.inputSnapshot?.routeSnapshot?.geographicRequest ?? null;
          operationalTariffAssessment = await assessPlatformOperationalTariffs({
            tx, route, packages, currency: booking.currency, now, handlingOperations: [],
            ...(storedGeographicRequest ? { geographicRequest: storedGeographicRequest } : {}),
          });
          if (operationalTariffAssessment.status !== "QUOTED"
            || !sameSnapshot(operationalAssessmentSignature(quote.inputSnapshot.operationalTariffAssessment),
              operationalAssessmentSignature(operationalTariffAssessment))
            || BigInt(operationalTariffAssessment.totals?.customerChargeMinor ?? "-1") !== quote.transportChargeMinor
            || BigInt(operationalTariffAssessment.totals?.totalCustomerChargeMinor ?? "-1") !== quote.totalCustomerChargeMinor
            || BigInt(operationalTariffAssessment.totals?.platformChargeMinor ?? "-1") !== quote.platformChargeMinor) {
            return conflict("OPERATIONAL_TARIFF_CHANGED", "One or more operational tariffs or availability records changed after this quote was issued. Request a fresh quote.");
          }
          packageRateSnapshot = operationalTariffAssessment.legs;
          currentRouteSnapshot = operationalTariffAssessment.routeSnapshot;
        } else if (quote.inputSnapshot?.source === "ADMIN_OPERATIONAL_TRIP") {
          if (!Array.isArray(quote.inputSnapshot.operationalLegs) || quote.inputSnapshot.operationalLegs.length === 0) {
            return conflict("OPERATIONAL_TRIP_SNAPSHOT_INVALID", "The operational quote has no execution-leg snapshot and cannot be accepted.");
          }
          if (!quote.inputSnapshot.issuedByUserId) {
            return conflict("OPERATIONAL_QUOTE_PROVENANCE_MISSING", "This operational quote lacks its original Admin author and cannot be accepted safely.");
          }
          if (!await validateOperationalTrip(tx, booking, quote, now)) {
            return conflict("OPERATIONAL_TRIP_CHANGED", "The operational route, package facts, hub eligibility or partner agreement changed after this quote was issued. Request a fresh operational quote.");
          }
          packageRateSnapshot = quote.inputSnapshot.operationalLegs;
        } else if (quote.inputSnapshot?.source === "ADMIN_PARTNER_RATE_QUOTE") {
          if (["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode)) {
            return conflict("OPERATIONAL_ROUTE_PRICING_REQUIRED", "This hub handoff route requires a quote issued from platform operational tariffs.");
          }
          const rate = await tx.partnerRate.findUnique({
            where: { id: quote.partnerRateId },
            include: { rateCard: { include: { agreement: { include: { partner: true } } } } },
          });
          const snapshot = quote.inputSnapshot.partnerRateSnapshot;
          const agreement = rate?.rateCard?.agreement;
          const packages = packageFacts(booking);
          const canonicalResolutionSnapshot = snapshot?.geographicResolution ?? null;
          const adminPartnerEndpointIds = [
            booking.pickupStateId, booking.pickupLgaId,
            booking.destinationStateId, booking.destinationLgaId,
          ];
          const adminPartnerEndpointCount = adminPartnerEndpointIds.filter(value => typeof value === "string" && value.trim()).length;
          let currentPartnerGeographicResolution = null;
          if (canonicalResolutionSnapshot && adminPartnerEndpointCount === 4) {
            currentPartnerGeographicResolution = await resolveGeographicCorridor({
              tx, serviceType: "PARCEL_DELIVERY",
              originStateId: booking.pickupStateId, originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId, destinationLgaId: booking.destinationLgaId,
              now,
            });
          }
          if (!rate || !agreement || packages.length !== 1
            || !rate.isActive
            || (canonicalResolutionSnapshot
              ? (adminPartnerEndpointCount !== 4
                || rate.geographicCorridorId !== canonicalResolutionSnapshot.corridor?.id
                || currentPartnerGeographicResolution?.status !== "RESOLVED"
                || !currentPartnerGeographicResolution.endpointServiceAvailability.originServiceZoneIds.includes(booking.pickupServiceZoneId)
                || !currentPartnerGeographicResolution.endpointServiceAvailability.destinationServiceZoneIds.includes(booking.destinationServiceZoneId)
                || !sameGeographicResolution(currentPartnerGeographicResolution, canonicalResolutionSnapshot))
              : (adminPartnerEndpointCount !== 0
                || rate.originServiceZoneId !== booking.pickupServiceZoneId
                || rate.destinationServiceZoneId !== booking.destinationServiceZoneId))
            || rate.serviceType !== "PARCEL_DELIVERY"
            || !rateFitsPackage(rate, packages[0])
            || rate.rateCard.status !== "ACTIVE"
            || rate.rateCard.currency !== booking.currency
            || rate.rateCard.effectiveFrom > now
            || (rate.rateCard.effectiveUntil && rate.rateCard.effectiveUntil <= now)
            || agreement.id !== quote.partnerAgreementId
            || agreement.status !== "ACTIVE"
            || agreement.currency !== booking.currency
            || agreement.effectiveFrom > now
            || (agreement.effectiveUntil && agreement.effectiveUntil <= now)
            || agreement.partner.status !== "ACTIVE"
            || agreement.partner.verificationStatus !== "VERIFIED"
            || snapshot?.rateId !== rate.id
            || snapshot?.rateCardId !== rate.rateCardId
            || snapshot?.rateCardVersion !== rate.rateCard.version
            || snapshot?.partnerAgreementId !== agreement.id
            || snapshot?.partnerId !== agreement.partnerId
            || snapshot?.parcelCategory !== rate.parcelCategory
            || snapshot?.minWeightGrams !== rate.minWeightGrams
            || snapshot?.maxWeightGrams !== rate.maxWeightGrams
            || snapshot?.transportChargeMinor !== rate.transportChargeMinor.toString()
            || snapshot?.estimatedTransitMinutes !== rate.estimatedTransitMinutes
            || quote.transportChargeMinor !== rate.transportChargeMinor) {
            return conflict("PARTNER_RATE_CHANGED", "The selected partner rate, card, agreement or package eligibility changed after this quote was issued. Request a fresh quote.");
          }
          packageRateSnapshot = [{
            packageSequence: 1,
            packageId: packages[0].id ?? null,
            packageRef: packages[0].externalPackageRef ?? "package-1",
            externalPackageRef: packages[0].externalPackageRef ?? null,
            packageCategory: packages[0].packageCategory,
            weightGrams: packages[0].weightGrams,
            rateId: rate.id,
            transportChargeMinor: rate.transportChargeMinor.toString(),
            estimatedTransitMinutes: rate.estimatedTransitMinutes,
          }];
        } else if (quote.inputSnapshot?.source === "ADMIN_MANUAL_PARTNER_QUOTE") {
          if (["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode)) {
            return conflict("OPERATIONAL_ROUTE_PRICING_REQUIRED", "This hub handoff route requires a quote issued from platform operational tariffs.");
          }
          const manualAgreement = await tx.partnerAgreement.findUnique({
            where: { id: quote.partnerAgreementId },
            include: { partner: true },
          });
          const snapshot = quote.inputSnapshot;
          if (!manualAgreement
            || manualAgreement.status !== "ACTIVE"
            || manualAgreement.partner.status !== "ACTIVE"
            || manualAgreement.partner.verificationStatus !== "VERIFIED"
            || manualAgreement.currency !== booking.currency
            || manualAgreement.effectiveFrom > now
            || (manualAgreement.effectiveUntil && manualAgreement.effectiveUntil <= now)
            || snapshot.partnerAgreementId !== manualAgreement.id
            || snapshot.partnerId !== manualAgreement.partnerId
            || typeof snapshot.manualQuoteReason !== "string"
            || !snapshot.manualQuoteReason.trim()
            || snapshot.manualQuoteReason !== quote.chargeBreakdown?.manualQuoteReason
            || quote.chargeBreakdown?.transportChargeMinor !== quote.transportChargeMinor.toString()
            || quote.chargeBreakdown?.platformChargeMinor !== quote.platformChargeMinor.toString()
            || quote.totalCustomerChargeMinor !== quote.transportChargeMinor + quote.collectionChargeMinor
              + quote.hubHandlingChargeMinor + quote.destinationDeliveryChargeMinor
              + quote.platformChargeMinor + quote.otherChargesMinor) {
            return conflict("PARTNER_AGREEMENT_CHANGED", "The approved partner agreement or manual quote authorization changed after this quote was issued. Request a fresh quote.");
          }
          packageRateSnapshot = {
            source: "ADMIN_MANUAL_PARTNER_QUOTE",
            partnerAgreementId: manualAgreement.id,
            partnerId: manualAgreement.partnerId,
            manualQuoteReason: snapshot.manualQuoteReason,
          };
        } else if (["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode)) {
          return conflict("OPERATIONAL_ROUTE_PRICING_REQUIRED", "This hub handoff route requires a quote issued from platform operational tariffs.");
        } else if (source === "PLATFORM_ROUTE_RATE" || canonicalPlatformQuote) {
          if (route.routeMode !== "LOCAL_DIRECT") {
            return conflict("QUOTE_ROUTE_CHANGED", "The resolved delivery route is no longer a local direct route. Request a fresh quote.");
          }
          const canonicalIdentity = [
            booking.pickupStateId,
            booking.pickupLgaId,
            booking.destinationStateId,
            booking.destinationLgaId,
          ];
          const canonicalIdentityCount = canonicalIdentity.filter(value => typeof value === "string" && value.trim()).length;
          if ((canonicalPlatformQuote && canonicalIdentityCount !== 4)
            || (!canonicalPlatformQuote && canonicalIdentityCount !== 0)) {
            return conflict("QUOTE_ENDPOINT_GEOGRAPHY_CHANGED", "The booking's canonical endpoint identity changed after this quote was issued. Request a fresh quote.");
          }
          const assessed = await assessPlatformRouteTariffs({
            tx,
            ...(canonicalPlatformQuote ? {
              originStateId: booking.pickupStateId,
              originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId,
              destinationLgaId: booking.destinationLgaId,
            } : {
              originServiceZoneId: booking.pickupServiceZoneId,
              destinationServiceZoneId: booking.destinationServiceZoneId,
            }),
            packages, currency: booking.currency, now, routeSnapshot, expiresAt: quote.expiresAt,
          });
          const option = assessed.options?.[0];
          if (assessed.status !== "QUOTED" || !option
            || option.currency !== quote.currency
            || !sameSnapshot(quote.inputSnapshot.packageRateSnapshot, option.rateSnapshot)
            || (canonicalPlatformQuote && !sameGeographicResolution(quote.inputSnapshot.geographicResolution, assessed.assessment.geographicResolution))
            || option.logisticsCost !== quote.transportChargeMinor
            || option.platformCharge !== quote.platformChargeMinor
            || option.customerCharge !== quote.totalCustomerChargeMinor
            || option.driverPayout.toString() !== quote.inputSnapshot.driverPayoutMinor) {
            return conflict("PLATFORM_TARIFF_CHANGED", "The platform tariff, corridor policy or internal execution allocation changed after this quote was issued. Request a fresh quote.");
          }
          if (canonicalPlatformQuote) currentRouteSnapshot = option.routeSnapshot ?? currentRouteSnapshot;
          payoutMinor = option.driverPayout.toString();
          packageRateSnapshot = option.rateSnapshot;
        } else if (quote.inputSnapshot?.source === "PARTNER_RATE_CARD") {
          if (route.routeMode !== "END_TO_END") {
            return conflict("QUOTE_ROUTE_CHANGED", "The resolved delivery route is no longer an end-to-end contracted partner route. Request a fresh quote.");
          }
          const storedGeographicResolution = quote.inputSnapshot?.geographicResolution ?? null;
          const canonicalEndpointIds = [
            booking.pickupStateId,
            booking.pickupLgaId,
            booking.destinationStateId,
            booking.destinationLgaId,
          ];
          const canonicalEndpointCount = canonicalEndpointIds.filter(value => typeof value === "string" && value.trim()).length;
          if ((storedGeographicResolution && canonicalEndpointCount !== 4)
            || (!storedGeographicResolution && canonicalEndpointCount !== 0)) {
            return conflict("QUOTE_ENDPOINT_GEOGRAPHY_CHANGED", "The booking's canonical endpoint identity changed after this quote was issued. Request a fresh quote.");
          }
          const canonicalPartnerQuote = Boolean(storedGeographicResolution);
          const result = await assessPartnerRates({
            tx,
            originServiceZoneId: booking.pickupServiceZoneId,
            destinationServiceZoneId: booking.destinationServiceZoneId,
            ...(canonicalPartnerQuote ? {
              originStateId: booking.pickupStateId,
              originLgaId: booking.pickupLgaId,
              destinationStateId: booking.destinationStateId,
              destinationLgaId: booking.destinationLgaId,
            } : {}),
            packages,
            currency: booking.currency,
            now,
          });
          const option = result.options?.find(candidate =>
            candidate.agreementId === quote.partnerAgreementId
            && candidate.partnerRateId === quote.partnerRateId
            && candidate.rateCardId === quote.inputSnapshot.partnerRateCardId);
          if (result.status !== "QUOTED" || !option
            || option.agreementId !== quote.partnerAgreementId
            || option.partnerId !== quote.inputSnapshot.partnerId
            || option.rateCardId !== quote.inputSnapshot.partnerRateCardId
            || option.rateCardVersion !== quote.inputSnapshot.partnerRateCardVersion
            || option.partnerRateId !== quote.partnerRateId
            || result.pricingRuleId !== quote.inputSnapshot.pricingRuleId
            || result.pricingRuleVersion !== quote.inputSnapshot.pricingRuleVersion
            || (canonicalPartnerQuote && !sameGeographicResolution(result.geographicResolution, storedGeographicResolution))
            || option.transportChargeMinor !== quote.transportChargeMinor
            || option.platformChargeMinor !== quote.platformChargeMinor
            || option.totalCustomerChargeMinor !== quote.totalCustomerChargeMinor
            || !sameSnapshot(option.packageRateSnapshot, quote.inputSnapshot.partnerRateSnapshots)) {
            return conflict("PARTNER_RATE_CHANGED", "The contracted partner rate, platform fee or commercial version changed after this quote was issued. Request a fresh quote.");
          }
          packageRateSnapshot = option.packageRateSnapshot;
        } else return conflict("UNSUPPORTED_QUOTE_SOURCE", "The quote has an unsupported pricing source.");
        const claimed = await tx.shipmentQuote.updateMany({ where: { id: quote.id, status: "OFFERED", expiresAt: { gt: now } }, data: { status: "ACCEPTED", acceptedAt: now, acceptedByUserId: userId } });
        if (claimed.count !== 1) return conflict("QUOTE_NOT_ACTIVE", "The quote has already been accepted or expired.");
        if (quote.assessmentGroupId) {
          await tx.shipmentQuote.updateMany({
            where: {
              parcelBookingId: booking.id,
              assessmentGroupId: quote.assessmentGroupId,
              id: { not: quote.id },
              status: "OFFERED",
            },
            data: { status: "SUPERSEDED" },
          });
        }
        const pricingSnapshot = {
          source, quoteId: quote.id, currency: quote.currency,
          transportChargeMinor: quote.transportChargeMinor.toString(),
          platformChargeMinor: quote.platformChargeMinor.toString(),
          totalCustomerChargeMinor: quote.totalCustomerChargeMinor.toString(),
          ...(payoutMinor != null ? { driverPayoutMinor: payoutMinor } : {}),
          ...(quote.inputSnapshot?.source === "ADMIN_OPERATIONAL_TRIP" ? {
            internalExecutionCostMinor: quote.inputSnapshot.operationalLegs.reduce(
              (total, leg) => total + BigInt(leg.driverPayoutMinor ?? leg.executionCostMinor ?? "0"), 0n,
            ).toString(),
          } : {}),
          packageRateSnapshot, routeSnapshot: currentRouteSnapshot,
          ...(operationalTariffAssessment ? {
            operationalTariffAssessment: operationalAssessmentSignature(operationalTariffAssessment),
            executionReadiness: operationalTariffAssessment.executionReadiness,
          } : {}),
          acceptedAt: now.toISOString(),
        };
        const nextBookingStatus = quote.inputSnapshot?.source === "ADMIN_OPERATIONAL_TRIP"
          ? "AWAITING_PAYMENT"
          : "AWAITING_PARTNER_ASSIGNMENT";
        const changed = await tx.parcelBooking.updateMany({ where: { id: booking.id, senderId: userId, status: "DRAFT" }, data: { status: nextBookingStatus, driverFareMinor: payoutMinor == null ? null : BigInt(quote.transportChargeMinor), connectionFeeMinor: quote.platformChargeMinor, customerPayableMinor: quote.totalCustomerChargeMinor, pricingRuleId: null, pricingSnapshot, updatedAt: now } });
        if (changed.count !== 1) throw new ConflictError("The booking changed while the quote was being accepted.", "BOOKING_STATE_CHANGED");
        const plan = await createPlan({ tx, booking: { ...booking, packages, pricingSnapshot }, quote: { ...quote, inputSnapshot: { ...quote.inputSnapshot, routeSnapshot: currentRouteSnapshot, packageRateSnapshot, ...(payoutMinor != null ? { driverPayoutMinor: payoutMinor } : {}) } }, actorUserId: userId, now });
        if ((source === "PLATFORM_ROUTE_RATE" || canonicalPlatformQuote) && (plan.legs.length !== 1 || plan.legs[0].type !== "LOCAL_PICKUP")) throw new ConflictError("This platform-priced route has no supported customer dispatch plan.", "CUSTOMER_ROUTE_DISPATCH_UNAVAILABLE");
        await tx.bookingEvent.create({ data: { parcelBookingId: booking.id, actorUserId: userId, eventType: "CUSTOMER_SHIPMENT_QUOTE_ACCEPTED", fromStatus: "DRAFT", toStatus: nextBookingStatus, metadata: { quoteId: quote.id, quoteVersion: quote.version, pricingSource: source, totalCustomerChargeMinor: quote.totalCustomerChargeMinor.toString(), deliveryLegIds: plan.legs.map(leg => leg.id) } } });
        return { quote: customerQuoteView({ ...quote, status: "ACCEPTED", acceptedAt: now }), booking: { id: booking.id, publicReference: booking.publicReference, status: nextBookingStatus, paymentStatus: booking.paymentStatus, currency: quote.currency, customerPayableMinor: quote.totalCustomerChargeMinor.toString() }, deliveryPlan: customerDeliveryPlanView(plan) };
      });
    },
  };
}
