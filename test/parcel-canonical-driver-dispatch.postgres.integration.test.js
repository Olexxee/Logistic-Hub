import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { PrismaClient } from "@prisma/client";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "1";

test("PostgreSQL canonical platform route quotes can create, list and accept fixed-payout driver offers", {
  skip: !enabled,
}, async () => {
  const [
    { createParcelBookingsRouter },
    { createDeliveryLegDispatchRouter },
    { errorHandler },
  ] = await Promise.all([
    import("../src/modules/parcels/parcel-bookings.routes.js"),
    import("../src/modules/delivery-legs/delivery-leg-dispatch.routes.js"),
    import("../src/shared/http/error-handler.js"),
  ]);

  const prisma = new PrismaClient();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const now = new Date();
  const cleanup = {
    bookingId: null,
    zoneIds: [],
    lgaIds: [],
    stateId: null,
    endpointIds: [],
    corridorId: null,
    routeRateId: null,
    routeAvailabilityId: null,
    senderId: null,
    driverUserId: null,
    driverProfileId: null,
    vehicleId: null,
    countryId: null,
    legIds: [],
  };
  let server;

  try {
    await prisma.$connect();

    const country = await prisma.country.upsert({
      where: { code: "NG" },
      create: { code: "NG", name: "Nigeria", isActive: true },
      update: { isActive: true },
    });

    const state = await prisma.state.create({
      data: {
        countryId: country.id,
        code: "OY-" + suffix,
        name: "Oyo Driver Dispatch " + suffix,
        isActive: true,
      },
    });
    cleanup.stateId = state.id;

    const [pickupLga, destinationLga] = await Promise.all([
      prisma.lGA.create({
        data: { stateId: state.id, code: "IBN-" + suffix, name: "Ibadan North " + suffix },
      }),
      prisma.lGA.create({
        data: { stateId: state.id, code: "IBNW-" + suffix, name: "Ibadan North West " + suffix },
      }),
    ]);
    cleanup.lgaIds = [pickupLga.id, destinationLga.id];

    const [pickupZone, destinationZone] = await Promise.all([
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
          code: "PICK-" + suffix,
          name: "Parcel Pickup " + suffix,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
          code: "DEST-" + suffix,
          name: "Parcel Destination " + suffix,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
    ]);
    cleanup.zoneIds = [pickupZone.id, destinationZone.id];

    await prisma.serviceZoneLga.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, stateId: state.id },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, stateId: state.id },
      ],
    });
    await prisma.lgaServiceAvailability.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
      ],
    });
    await prisma.serviceAvailability.createMany({
      data: [
        { serviceZoneId: pickupZone.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
        { serviceZoneId: destinationZone.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
      ],
    });

    const [originEndpoint, destinationEndpoint] = await Promise.all([
      prisma.geographicEndpoint.create({
        data: {
          scope: "LGA",
          stateId: state.id,
          lgaId: pickupLga.id,
          canonicalKey: "LGA:" + pickupLga.id,
        },
      }),
      prisma.geographicEndpoint.create({
        data: {
          scope: "LGA",
          stateId: state.id,
          lgaId: destinationLga.id,
          canonicalKey: "LGA:" + destinationLga.id,
        },
      }),
    ]);
    cleanup.endpointIds = [originEndpoint.id, destinationEndpoint.id];

    const corridor = await prisma.geographicCorridor.create({
      data: {
        originEndpointId: originEndpoint.id,
        destinationEndpointId: destinationEndpoint.id,
        serviceType: "PARCEL_DELIVERY",
        isEnabled: true,
        allowsLgaFallback: false,
        policyVersion: 4,
      },
    });
    cleanup.corridorId = corridor.id;

    const effectiveFrom = new Date(now.getTime() - 60_000);
    const routeAvailability = await prisma.platformRouteAvailability.create({
      data: {
        geographicCorridorId: corridor.id,
        serviceType: "PARCEL_DELIVERY",
        isEnabled: true,
      },
    });
    cleanup.routeAvailabilityId = routeAvailability.id;

    const routeRate = await prisma.platformRouteRate.create({
      data: {
        geographicCorridorId: corridor.id,
        serviceType: "PARCEL_DELIVERY",
        parcelCategory: "other",
        minWeightGrams: 1,
        maxWeightGrams: 1000,
        currency: "NGN",
        customerTransportChargeMinor: 10000n,
        platformChargeMinor: 500n,
        driverPayoutMinor: 9500n,
        estimatedTransitMinutes: 90,
        version: 1,
        status: "ACTIVE",
        effectiveFrom,
        publishedAt: effectiveFrom,
      },
    });
    cleanup.routeRateId = routeRate.id;

    const sender = await prisma.user.create({
      data: {
        fullName: "Parcel Dispatch Sender " + suffix,
        email: "parcel.dispatch.sender." + suffix.toLowerCase() + "@example.invalid",
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerifiedAt: now,
      },
    });
    cleanup.senderId = sender.id;

    const driverUser = await prisma.user.create({
      data: {
        fullName: "Parcel Dispatch Driver " + suffix,
        email: "parcel.dispatch.driver." + suffix.toLowerCase() + "@example.invalid",
        role: "DRIVER",
        status: "ACTIVE",
        emailVerifiedAt: now,
      },
    });
    cleanup.driverUserId = driverUser.id;

    const driverProfile = await prisma.driverProfile.create({
      data: {
        userId: driverUser.id,
        verificationStatus: "VERIFIED",
        kycTier: "FULL",
        isOnline: true,
        isAvailable: true,
        serviceRadiusMeters: 5000,
        lastLocationAt: now,
      },
    });
    cleanup.driverProfileId = driverProfile.id;

    await prisma.driverServiceAvailability.create({
      data: {
        driverProfileId: driverProfile.id,
        serviceType: "PARCEL_DELIVERY",
        isAvailable: true,
      },
    });
    await prisma.driverLgaCoverage.create({
      data: {
        driverProfileId: driverProfile.id,
        lgaId: pickupLga.id,
        serviceType: "PARCEL_DELIVERY",
        isEnabled: true,
      },
    });
    await prisma.driverCoverage.createMany({
      data: [
        { driverProfileId: driverProfile.id, serviceZoneId: pickupZone.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
        { driverProfileId: driverProfile.id, serviceZoneId: destinationZone.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
      ],
    });
    await prisma.driverCapabilityGrant.create({
      data: {
        driverProfileId: driverProfile.id,
        capability: "PICKUP_COLLECTION",
        status: "APPROVED",
        reviewedAt: now,
      },
    });

    const vehicle = await prisma.vehicle.create({
      data: {
        driverProfileId: driverProfile.id,
        type: "MOTORCYCLE",
        make: "Integration",
        model: "Dispatch Test",
        registrationPlate: "TEST-" + suffix,
        verificationStatus: "VERIFIED",
        isActive: true,
        parcelCapacity: "SMALL",
      },
    });
    cleanup.vehicleId = vehicle.id;
    await prisma.vehicleServiceCapability.create({
      data: {
        vehicleId: vehicle.id,
        capability: "PICKUP_COLLECTION",
        status: "APPROVED",
        reviewedAt: now,
      },
    });
    await prisma.driverLocation.create({
      data: {
        driverProfileId: driverProfile.id,
        latitude: 6.5244,
        longitude: 3.3792,
        accuracyMeters: 10,
        recordedAt: now,
      },
    });

    const booking = await prisma.parcelBooking.create({
      data: {
        publicReference: "LH-PCL-DISPATCH-" + suffix,
        senderId: sender.id,
        pickupServiceZoneId: pickupZone.id,
        destinationServiceZoneId: destinationZone.id,
        pickupStateId: state.id,
        pickupLgaId: pickupLga.id,
        destinationStateId: state.id,
        destinationLgaId: destinationLga.id,
        status: "DRAFT",
        paymentStatus: "INITIALIZED",
        currency: "NGN",
        pickupAddress: "Integration pickup address",
        pickupLatitude: 6.5244,
        pickupLongitude: 3.3792,
        destinationAddress: "Integration destination address",
        destinationLatitude: 6.525,
        destinationLongitude: 3.38,
        recipientName: "Integration Recipient",
        recipientPhone: "+2348000000000",
        connectionFeeMinor: 0n,
        pricingSnapshot: { status: "AWAITING_ROUTE_QUOTE", source: "NO_LEGACY_ZONE_RULE", currency: "NGN" },
      },
    });
    cleanup.bookingId = booking.id;
    await prisma.parcelBookingPackage.create({
      data: {
        parcelBookingId: booking.id,
        packageSequence: 1,
        packageCategory: "other",
        description: "Small parcel for dispatch integration",
        weightGrams: 500,
        assessmentStatus: "DECLARED",
        assessmentSource: "CUSTOMER_DECLARED",
      },
    });

    const authMiddleware = (req, _res, next) => {
      req.user = {
        id: req.get("x-test-user-id"),
        role: req.get("x-test-user-role") ?? "CUSTOMER",
      };
      next();
    };
    const app = express();
    app.use(express.json());
    app.use("/api/v1/parcel-bookings", createParcelBookingsRouter({
      prismaClient: prisma,
      authMiddleware,
    }));
    app.use("/api/v1", createDeliveryLegDispatchRouter({
      prismaClient: prisma,
      authMiddleware,
    }));
    app.use(errorHandler);

    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", resolve);
    });
    const baseUrl = "http://127.0.0.1:" + server.address().port;
    const senderHeaders = {
      "content-type": "application/json",
      "x-test-user-id": sender.id,
      "x-test-user-role": "CUSTOMER",
    };
    const driverHeaders = {
      "content-type": "application/json",
      "x-test-user-id": driverUser.id,
      "x-test-user-role": "DRIVER",
    };

    const quoteResponse = await fetch(baseUrl + "/api/v1/parcel-bookings/" + booking.id + "/quotes", {
      method: "POST",
      headers: senderHeaders,
      body: JSON.stringify({ expiresInMinutes: 15 }),
    });
    const quoteBody = await quoteResponse.json();
    assert.equal(quoteResponse.status, 201, JSON.stringify(quoteBody));
    assert.equal(quoteBody.data.assessment.source, "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR");
    assert.equal(quoteBody.data.assessment.routeMode, "LOCAL_DIRECT");
    assert.equal(quoteBody.data.quote.totalCustomerChargeMinor, "10500");

    const quoteId = quoteBody.data.quote.id;
    const acceptQuoteResponse = await fetch(
      baseUrl + "/api/v1/parcel-bookings/" + booking.id + "/quotes/" + quoteId + "/accept",
      { method: "POST", headers: senderHeaders, body: JSON.stringify({}) },
    );
    const acceptQuoteBody = await acceptQuoteResponse.json();
    assert.equal(acceptQuoteResponse.status, 200, JSON.stringify(acceptQuoteBody));
    assert.equal(acceptQuoteBody.data.deliveryPlan.legs.length, 1);
    assert.equal(acceptQuoteBody.data.deliveryPlan.legs[0].type, "LOCAL_PICKUP");

    const legId = acceptQuoteBody.data.deliveryPlan.legs[0].id;
    cleanup.legIds = [legId];
    const persistedPricing = await prisma.parcelBooking.findUnique({ where: { id: booking.id } });
    assert.equal(persistedPricing.pricingSnapshot.source, "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR");
    assert.equal(persistedPricing.driverFareMinor, 10000n);
    assert.equal(persistedPricing.connectionFeeMinor, 500n);
    assert.equal(persistedPricing.customerPayableMinor, 10500n);
    assert.equal(persistedPricing.pricingSnapshot.driverPayoutMinor, "9500");
    assert.equal(persistedPricing.pricingSnapshot.packageRateSnapshot[0].geographicCorridorId, corridor.id);
    assert.equal(persistedPricing.pricingSnapshot.packageRateSnapshot[0].geographicCorridorPolicyVersion, 4);

    const matchingUrl = baseUrl + "/api/v1/delivery-legs/" + legId + "/request-matching";
    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 5 },
    });
    const blockedMatchingResponse = await fetch(matchingUrl, { method: "POST", headers: senderHeaders });
    const blockedMatchingBody = await blockedMatchingResponse.json();
    assert.equal(blockedMatchingResponse.status, 409);
    assert.equal(blockedMatchingBody.error.code, "PLATFORM_ROUTE_UNAVAILABLE");
    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 4 },
    });

    const matchingResponse = await fetch(matchingUrl, { method: "POST", headers: senderHeaders });
    const matchingBody = await matchingResponse.json();
    assert.equal(matchingResponse.status, 202, JSON.stringify(matchingBody));
    assert.equal(matchingBody.data.offersCreated, 1);
    assert.equal(matchingBody.data.replay, undefined);

    const replayResponse = await fetch(matchingUrl, { method: "POST", headers: senderHeaders });
    const replayBody = await replayResponse.json();
    assert.equal(replayResponse.status, 202, JSON.stringify(replayBody));
    assert.equal(replayBody.data.offersCreated, 1);
    assert.equal(replayBody.data.replay, true);

    const driverOffersResponse = await fetch(baseUrl + "/api/v1/driver/delivery-leg-offers", {
      headers: driverHeaders,
    });
    const driverOffersBody = await driverOffersResponse.json();
    assert.equal(driverOffersResponse.status, 200, JSON.stringify(driverOffersBody));
    assert.equal(driverOffersBody.data.length, 1);
    const offerId = driverOffersBody.data[0].id;

    const acceptanceKey = "parcel-fixed-payout-accept-" + suffix;
    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 5 },
    });
    const blockedAcceptResponse = await fetch(
      baseUrl + "/api/v1/driver/delivery-leg-offers/" + offerId + "/accept-fixed-payout",
      {
        method: "POST",
        headers: { ...driverHeaders, "Idempotency-Key": acceptanceKey + "-blocked" },
        body: JSON.stringify({ vehicleId: vehicle.id }),
      },
    );
    const blockedAcceptBody = await blockedAcceptResponse.json();
    assert.equal(blockedAcceptResponse.status, 409);
    assert.equal(blockedAcceptBody.error.code, "PLATFORM_ROUTE_UNAVAILABLE");
    const stillOffered = await prisma.deliveryLegOffer.findUnique({ where: { id: offerId } });
    assert.equal(stillOffered.status, "OFFERED");
    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 4 },
    });

    const dispatchPolicy = await import("../src/modules/drivers/driver-dispatch-eligibility.js");
    const { env } = await import("../src/config/env.js");
    const dispatchNow = new Date();
    const reservationWhere = {
      id: driverProfile.id,
      verificationStatus: "VERIFIED",
      kycTier: "FULL",
      suspendedAt: null,
      isOnline: true,
      lastLocationAt: {
        gte: new Date(dispatchNow.getTime() - env.DRIVER_LOCATION_MAX_AGE_SECONDS * 1000),
        lte: dispatchNow,
      },
      user: { is: { role: "DRIVER", status: "ACTIVE", emailVerifiedAt: { not: null } } },
      ...dispatchPolicy.activeDriverCapabilityWhere("PICKUP_COLLECTION"),
      ...dispatchPolicy.activeDriverDocumentWhere(dispatchNow, env.DRIVER_KYC_MODE === "STRICT"),
      vehicles: {
        some: {
          id: vehicle.id,
          ...dispatchPolicy.eligibleVehicleWhere({
            capability: "PICKUP_COLLECTION",
            now: dispatchNow,
            strictMode: env.DRIVER_KYC_MODE === "STRICT",
          }),
        },
      },
      AND: [
        dispatchPolicy.driverServiceEligibilityWhere({
          serviceType: "PARCEL_DELIVERY",
          requiredLgaIds: [pickupLga.id],
        }),
        {
          coverage: {
            some: {
              serviceZoneId: pickupZone.id,
              serviceType: "PARCEL_DELIVERY",
              isEnabled: true,
              serviceZone: { is: dispatchPolicy.activeServiceZoneWhere(dispatchNow) },
            },
          },
        },
        {
          coverage: {
            some: {
              serviceZoneId: destinationZone.id,
              serviceType: "PARCEL_DELIVERY",
              isEnabled: true,
              serviceZone: { is: dispatchPolicy.activeServiceZoneWhere(dispatchNow) },
            },
          },
        },
      ],
      assignments: {
        none: {
          status: {
            in: ["AWAITING_PAYMENT", "ACCEPTED", "ARRIVED_AT_PICKUP", "PICKUP_CONFIRMED", "IN_PROGRESS", "ARRIVED_AT_DESTINATION"],
          },
        },
      },
    };
    const reservableDriver = await prisma.driverProfile.findFirst({
      where: reservationWhere,
      select: { id: true },
    });
    assert.equal(reservableDriver?.id, driverProfile.id, "The synthetic driver should satisfy the same atomic reservation predicate used by dispatch.");

    const acceptDriverResponse = await fetch(
      baseUrl + "/api/v1/driver/delivery-leg-offers/" + offerId + "/accept-fixed-payout",
      {
        method: "POST",
        headers: { ...driverHeaders, "Idempotency-Key": acceptanceKey },
        body: JSON.stringify({ vehicleId: vehicle.id }),
      },
    );
    const acceptDriverBody = await acceptDriverResponse.json();
    assert.equal(acceptDriverResponse.status, 200, JSON.stringify(acceptDriverBody));
    assert.equal(acceptDriverBody.data.status, "AWAITING_PAYMENT");
    assert.equal(acceptDriverBody.data.fixedPayoutMinor, "9500");
    assert.equal(acceptDriverBody.data.paymentRequired, true);

    const replayAcceptResponse = await fetch(
      baseUrl + "/api/v1/driver/delivery-leg-offers/" + offerId + "/accept-fixed-payout",
      {
        method: "POST",
        headers: { ...driverHeaders, "Idempotency-Key": acceptanceKey },
        body: JSON.stringify({ vehicleId: vehicle.id }),
      },
    );
    const replayAcceptBody = await replayAcceptResponse.json();
    assert.equal(replayAcceptResponse.status, 200, JSON.stringify(replayAcceptBody));
    assert.equal(replayAcceptBody.data.replay, true);
    assert.equal(replayAcceptBody.data.assignmentId, acceptDriverBody.data.assignmentId);

    const [persistedOffer, persistedLeg, persistedBooking, assignment, assignmentCount, matchingEvents] = await Promise.all([
      prisma.deliveryLegOffer.findUnique({ where: { id: offerId } }),
      prisma.deliveryLeg.findUnique({ where: { id: legId } }),
      prisma.parcelBooking.findUnique({ where: { id: booking.id } }),
      prisma.driverAssignment.findFirst({ where: { deliveryLegId: legId, driverProfileId: driverProfile.id } }),
      prisma.driverAssignment.count({ where: { deliveryLegId: legId } }),
      prisma.bookingEvent.findMany({
        where: {
          parcelBookingId: booking.id,
          eventType: { in: ["DELIVERY_LEG_MATCHING_REQUESTED", "PLATFORM_FIXED_PAYOUT_DRIVER_RESERVED"] },
        },
      }),
    ]);
    assert.equal(persistedOffer.status, "ACCEPTED");
    assert.equal(persistedOffer.fixedPayoutMinor, 9500n);
    assert.equal(persistedLeg.status, "AWAITING_PAYMENT");
    assert.equal(persistedBooking.status, "AWAITING_PAYMENT");
    assert.equal(persistedBooking.paymentStatus, "INITIALIZED");
    assert.equal(assignment.status, "AWAITING_PAYMENT");
    assert.equal(assignment.agreedFareMinor, 9500n);
    assert.equal(assignment.vehicleId, vehicle.id);
    assert.equal(assignmentCount, 1);
    assert.equal(matchingEvents.filter(event => event.eventType === "DELIVERY_LEG_MATCHING_REQUESTED").length, 1);
    assert.equal(matchingEvents.filter(event => event.eventType === "PLATFORM_FIXED_PAYOUT_DRIVER_RESERVED").length, 1);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (cleanup.bookingId) {
        await prisma.bookingEvent.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        if (cleanup.legIds.length) {
          await prisma.deliveryLegOffer.deleteMany({ where: { deliveryLegId: { in: cleanup.legIds } } });
          await prisma.driverAssignment.deleteMany({ where: { deliveryLegId: { in: cleanup.legIds } } });
          await prisma.deliveryLeg.deleteMany({ where: { id: { in: cleanup.legIds } } });
        }
        await prisma.shipmentQuote.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.parcelBookingPackage.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.parcelBooking.deleteMany({ where: { id: cleanup.bookingId } });
      }
      if (cleanup.driverUserId) {
        await prisma.user.deleteMany({ where: { id: cleanup.driverUserId } });
      }
      if (cleanup.senderId) {
        await prisma.user.deleteMany({ where: { id: cleanup.senderId } });
      }
      if (cleanup.routeRateId) {
        await prisma.platformRouteRate.deleteMany({ where: { id: cleanup.routeRateId } });
      }
      if (cleanup.routeAvailabilityId) {
        await prisma.platformRouteAvailability.deleteMany({ where: { id: cleanup.routeAvailabilityId } });
      }
      if (cleanup.corridorId) {
        await prisma.geographicCorridor.deleteMany({ where: { id: cleanup.corridorId } });
      }
      if (cleanup.endpointIds.length) {
        await prisma.geographicEndpoint.deleteMany({ where: { id: { in: cleanup.endpointIds } } });
      }
      if (cleanup.zoneIds.length) {
        await prisma.serviceZone.deleteMany({ where: { id: { in: cleanup.zoneIds } } });
      }
      if (cleanup.lgaIds.length) {
        await prisma.lGA.deleteMany({ where: { id: { in: cleanup.lgaIds } } });
      }
      if (cleanup.stateId) {
        await prisma.state.deleteMany({ where: { id: cleanup.stateId } });
      }

    } finally {
      await prisma.$disconnect();
    }
  }
});
