import { resolveDeliveryRoute } from "./delivery-route-planner.js";

function isPlatformOperationalQuote(quote) {
  return quote.inputSnapshot?.source === "PLATFORM_OPERATIONAL_TARIFF"
    || (quote.inputSnapshot?.source === "INTEGRATION_QUOTE"
      && quote.inputSnapshot?.routeSnapshot?.routeMode === "HUB_ASSISTED");
}

function quotePricingSource(quote, driverPayoutMinor) {
  if (isPlatformOperationalQuote(quote)) return "PLATFORM_OPERATIONAL_TARIFF";
  return driverPayoutMinor != null ? "PLATFORM_ROUTE_RATE" : "CONTRACTED_PARTNER_RATE";
}

function legData({
  parcelBookingId, sequence, type, status, originServiceZoneId, destinationServiceZoneId,
  originHubPointId = null, destinationHubPointId = null,
  originLatitude, originLongitude, destinationLatitude, destinationLongitude,
  quoteId, quote, driverPayoutMinor = null, operationalLeg = null, now,
}) {
  return {
    parcelBookingId,
    sequence,
    type,
    status,
    originServiceZoneId,
    destinationServiceZoneId,
    originHubPointId,
    destinationHubPointId,
    originLatitude,
    originLongitude,
    destinationLatitude,
    destinationLongitude,
    plannedAt: now,
    ...(status === "ASSIGNED" ? { assignedAt: now } : {}),
    metadata: operationalLeg ? {
      quoteId, routePlanVersion: quote.inputSnapshot?.routeSnapshot?.routePlanVersion ?? 1, pricingSource: "ADMIN_OPERATIONAL_TRIP",
      executionType: operationalLeg.executionType,
      driverPayoutMinor: operationalLeg.driverPayoutMinor ?? null,
      payeeName: operationalLeg.payeeName ?? null,
      payeePhone: operationalLeg.payeePhone ?? null,
      partnerId: operationalLeg.partnerId ?? null, agreementId: operationalLeg.agreementId ?? null,
      executionCostMinor: operationalLeg.executionCostMinor ?? null,
      customerChargeMinor: operationalLeg.customerChargeMinor,
    } : {
      quoteId, routePlanVersion: quote.inputSnapshot?.routeSnapshot?.routePlanVersion ?? 1, driverPayoutMinor,
      pricingSource: quotePricingSource(quote, driverPayoutMinor),
      ...(isPlatformOperationalQuote(quote) ? {
        requiresOperationalReview: true,
        executionReadiness: "NOT_ASSESSED",
        executionReviewReason: "EXECUTION_ACTOR_AND_COST_NOT_RESOLVED",
      } : {}),
    },
  };
}

/**
 * Creates the execution legs from the same route resolver used by integration quoting.
 * A persisted END_TO_END quote pins its one-leg topology even if hubs become eligible later.
 */
export async function createMultiLegPlan({ tx, booking, quote, actorUserId, now = new Date() }) {
  if (!tx || !booking || !quote) throw new Error("A transaction, booking and accepted quote are required.");

  const quoteRoute = quote.inputSnapshot?.routeSnapshot ?? quote.routeSnapshot ?? null;
  const plan = await resolveDeliveryRoute({
    tx,
    booking,
    routeModeOverride: ["END_TO_END", "LOCAL_DIRECT", "HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(quoteRoute?.routeMode) ? quoteRoute.routeMode : undefined,
    routeSnapshot: quoteRoute,
    now,
  });

  const legs = [];
  const operationalLegs = quote.inputSnapshot?.source === "ADMIN_OPERATIONAL_TRIP" ? quote.inputSnapshot.operationalLegs : null;
  const definitions = operationalLegs
    ? operationalLegs.map(leg => ({
      ...leg, status: leg.executionType === "PLATFORM_MANAGED_DRIVER" ? "ASSIGNED" : "READY_FOR_ASSIGNMENT",
      originLatitude: leg.origin?.latitude ?? booking.pickupLatitude,
      originLongitude: leg.origin?.longitude ?? booking.pickupLongitude,
      destinationLatitude: leg.destination?.latitude ?? booking.destinationLatitude,
      destinationLongitude: leg.destination?.longitude ?? booking.destinationLongitude,
    }))
    : quoteRoute?.routeMode === "LOCAL_DIRECT"
      ? [{
        sequence: 1, type: "LOCAL_PICKUP", status: "READY_FOR_ASSIGNMENT",
        originServiceZoneId: booking.pickupServiceZoneId,
        destinationServiceZoneId: booking.destinationServiceZoneId,
        originLatitude: booking.pickupLatitude, originLongitude: booking.pickupLongitude,
        destinationLatitude: booking.destinationLatitude, destinationLongitude: booking.destinationLongitude,
      }]
      : plan.legs;
  for (const definition of definitions) {
    const pricingPendingExecutionReview = isPlatformOperationalQuote(quote);
    const leg = await tx.deliveryLeg.create({
      data: legData({
        parcelBookingId: booking.id,
        quoteId: quote.id,
        quote,
        driverPayoutMinor: operationalLegs ? definition.driverPayoutMinor ?? null : quote.inputSnapshot?.driverPayoutMinor ?? null,
        operationalLeg: operationalLegs ? definition : null,
        now,
        ...definition,
        ...(pricingPendingExecutionReview ? { status: "PLANNED" } : {}),
      }),
      select: {
        id: true, sequence: true, type: true, status: true,
        originServiceZoneId: true, destinationServiceZoneId: true,
        originHubPointId: true, destinationHubPointId: true,
        metadata: true,
      },
    });
    legs.push(leg);
    if (operationalLegs && definition.executionType === "PLATFORM_MANAGED_DRIVER") {
      await tx.manualOperationalSettlement.create({ data: {
        deliveryLegId: leg.id,
        payeeName: definition.payeeName,
        payeePhone: definition.payeePhone ?? null,
        amountMinor: BigInt(definition.driverPayoutMinor),
        currency: quote.currency,
        reason: quote.inputSnapshot.reason,
        createdByUserId: quote.inputSnapshot?.issuedByUserId ?? actorUserId,
      } });
    }
  }

  return {
    routeMode: plan.routeMode,
    originHub: plan.originHub,
    destinationHub: plan.destinationHub,
    legs,
  };
}

export async function getExistingDeliveryRoutePlan({ tx, bookingId }) {
  const legs = await tx.deliveryLeg.findMany({
    where: { parcelBookingId: bookingId },
    orderBy: { sequence: "asc" },
    include: {
      originHubPoint: { select: { id: true, name: true } },
      destinationHubPoint: { select: { id: true, name: true } },
    },
  });
  if (legs.length === 0) return { routeMode: "LOCAL_DIRECT", originHub: null, destinationHub: null, legs: [] };
  const hubAssisted = legs.some((leg) => leg.type === "LOCAL_PICKUP")
    && legs.some((leg) => leg.type === "FINAL_MILE");
  const hubDropOffDirect = legs.length === 1
    && legs[0].type === "FINAL_MILE"
    && Boolean(legs[0].originHubPointId)
    && !legs[0].destinationHubPointId;
  const hubDropOffAssisted = legs.length === 2
    && legs[0].type === "INTERSTATE_TRANSPORT"
    && legs[1].type === "FINAL_MILE"
    && Boolean(legs[0].originHubPointId)
    && Boolean(legs[0].destinationHubPointId)
    && legs[1].originHubPointId === legs[0].destinationHubPointId;
  const recipientCollectionDirect = (legs.length === 1
    && ((legs[0].type === "HUB_TRANSFER" && Boolean(legs[0].originHubPointId) && Boolean(legs[0].destinationHubPointId))
      || (legs[0].type === "LOCAL_PICKUP" && !legs[0].originHubPointId && Boolean(legs[0].destinationHubPointId))))
    || (legs.length === 2
      && legs[0].type === "LOCAL_PICKUP" && !legs[0].originHubPointId
      && legs[1].type === "HUB_TRANSFER"
      && legs[0].destinationHubPointId === legs[1].originHubPointId
      && Boolean(legs[1].destinationHubPointId));
  const recipientCollectionAssisted = (legs.length === 1
    && legs[0].type === "INTERSTATE_TRANSPORT"
    && Boolean(legs[0].originHubPointId) && Boolean(legs[0].destinationHubPointId))
    || (legs.length === 2
      && legs[0].type === "LOCAL_PICKUP" && !legs[0].originHubPointId
      && legs[1].type === "INTERSTATE_TRANSPORT"
      && legs[0].destinationHubPointId === legs[1].originHubPointId
      && Boolean(legs[1].destinationHubPointId));
  const localDirect = legs.length === 1
    && legs[0].type === "LOCAL_PICKUP"
    && !legs[0].originHubPointId
    && !legs[0].destinationHubPointId;
  return {
    routeMode: recipientCollectionDirect ? "HUB_COLLECTION_DIRECT"
      : recipientCollectionAssisted ? "HUB_COLLECTION_HUB_ASSISTED"
        : hubDropOffDirect ? "HUB_DROP_OFF_DIRECT"
          : hubDropOffAssisted ? "HUB_DROP_OFF_HUB_ASSISTED"
            : localDirect ? "LOCAL_DIRECT" : hubAssisted ? "HUB_ASSISTED" : "END_TO_END",
    originHub: recipientCollectionDirect && legs.length === 1 && legs[0].type === "LOCAL_PICKUP" ? null
      : legs.find((leg) => leg.type === "LOCAL_PICKUP")?.destinationHubPoint
        ?? legs.find((leg) => leg.sequence === 1)?.originHubPoint
        ?? legs.find((leg) => leg.originHubPoint)?.originHubPoint
        ?? null,
    destinationHub: recipientCollectionDirect || recipientCollectionAssisted
      ? legs.at(-1)?.destinationHubPoint ?? null
      : hubDropOffDirect ? null
        : legs.find((leg) => leg.type === "FINAL_MILE" && leg.originHubPoint)?.originHubPoint
          ?? legs.find((leg) => leg.destinationHubPoint)?.destinationHubPoint
          ?? null,
    legs: legs.map((leg) => ({
      id: leg.id,
      sequence: leg.sequence,
      type: leg.type,
      status: leg.status,
      originServiceZoneId: leg.originServiceZoneId,
      destinationServiceZoneId: leg.destinationServiceZoneId,
      originHubPointId: leg.originHubPointId,
      destinationHubPointId: leg.destinationHubPointId,
    })),
  };
}
