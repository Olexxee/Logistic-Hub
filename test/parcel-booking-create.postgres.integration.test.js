import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { PrismaClient } from "@prisma/client";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "1";

test("PostgreSQL parcel assessment and draft creation enforce exact LGA serviceability and idempotency", {
  skip: !enabled,
}, async () => {
  const [{ createParcelBookingsRouter }, { errorHandler }] = await Promise.all([
    import("../src/modules/parcels/parcel-bookings.routes.js"),
    import("../src/shared/http/error-handler.js"),
  ]);
  const prisma = new PrismaClient();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const senderEmail = `parcel.create.integration.${suffix.toLowerCase()}@example.invalid`;
  const idempotencyKey = `parcel-create-integration-${suffix}`;
  const cleanup = {
    bookingId: null,
    zoneIds: [],
    lgaIds: [],
    stateIds: [],
    countryId: null,
    senderId: null,
  };
  let server;

  try {
    await prisma.$connect();

    const country = await prisma.country.create({
      data: { code: "NG", name: "Nigeria", isActive: true },
    });
    cleanup.countryId = country.id;

    const [pickupState, destinationState] = await Promise.all([
      prisma.state.create({ data: { countryId: country.id, code: `OY-${suffix}`, name: `Oyo Integration ${suffix}`, isActive: true } }),
      prisma.state.create({ data: { countryId: country.id, code: `OG-${suffix}`, name: `Ogun Integration ${suffix}`, isActive: true } }),
    ]);
    cleanup.stateIds = [pickupState.id, destinationState.id];

    const [pickupLga, uncoveredLga, destinationLga] = await Promise.all([
      prisma.lGA.create({ data: { stateId: pickupState.id, code: `IBN-${suffix}`, name: `Ibadan North ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: pickupState.id, code: `IBSE-${suffix}`, name: `Ibadan South East ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: destinationState.id, code: `ABE-${suffix}`, name: `Abeokuta Integration ${suffix}` } }),
    ]);
    cleanup.lgaIds = [pickupLga.id, uncoveredLga.id, destinationLga.id];

    const [pickupZone, destinationZone] = await Promise.all([
      prisma.serviceZone.create({
        data: {
          stateId: pickupState.id,
          code: `PICK-${suffix}`,
          name: `Parcel Pickup ${suffix}`,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
      prisma.serviceZone.create({
        data: {
          stateId: destinationState.id,
          code: `DEST-${suffix}`,
          name: `Parcel Destination ${suffix}`,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
    ]);
    cleanup.zoneIds = [pickupZone.id, destinationZone.id];

    await prisma.serviceZoneLga.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, stateId: pickupState.id },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, stateId: destinationState.id },
      ],
    });
    await prisma.lgaServiceAvailability.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
      ],
    });

    const sender = await prisma.user.create({
      data: {
        fullName: "Parcel Create Integration Sender",
        email: senderEmail,
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerifiedAt: null,
      },
    });
    cleanup.senderId = sender.id;

    const app = express();
    app.use(express.json());
    app.use("/api/v1/parcel-bookings", createParcelBookingsRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.get("x-test-user-id"), role: "CUSTOMER" };
        next();
      },
      quoteServiceOptions: {
        assessPartnerRates: async ({ packages }) => {
          const geographicResolution = {
            status: "RESOLVED",
            corridor: { id: "integration-corridor", policyVersion: 1 },
            matchMode: "EXACT",
          };
          return {
            status: "QUOTED",
            pricingRuleId: "integration-pricing-rule",
            pricingRuleVersion: 1,
            geographicResolution,
            options: [{
              agreementId: null,
              partnerRateId: null,
              partnerId: "integration-partner",
              partnerName: "Integration Partner",
              rateCardId: "integration-rate-card",
              rateCardVersion: 1,
              geographicResolution,
              transportChargeMinor: 10000n,
              platformChargeMinor: 500n,
              totalCustomerChargeMinor: 10500n,
              estimatedTransitMinutes: 120,
              packageRateSnapshot: packages.map((pkg, index) => ({
                packageSequence: index + 1,
                packageRef: pkg.externalPackageRef ?? `package-${index + 1}`,
                packageCategory: pkg.packageCategory,
                weightGrams: pkg.weightGrams,
                transportChargeMinor: "10000",
              })),
            }],
          };
        },
      },
    }));
    app.use(errorHandler);

    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", resolve);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/parcel-bookings`;
    const headers = {
      "content-type": "application/json",
      "x-test-user-id": sender.id,
    };

    const assessmentInput = {
      pickup: { latitude: 7.3775, longitude: 3.947 },
      pickupStateId: pickupState.id,
      pickupLgaId: pickupLga.id,
      destination: { latitude: 7.4011, longitude: 3.9175 },
      destinationStateId: destinationState.id,
      destinationLgaId: destinationLga.id,
    };

    const assessmentResponse = await fetch(`${baseUrl}/address-assessment`, {
      method: "POST",
      headers,
      body: JSON.stringify(assessmentInput),
    });
    const assessmentBody = await assessmentResponse.json();

    assert.equal(assessmentResponse.status, 200, JSON.stringify(assessmentBody));
    assert.equal(assessmentBody.success, true);
    assert.equal(assessmentBody.data.assessmentOnly, true);
    assert.equal(assessmentBody.data.endpointsCovered, true);
    assert.equal(assessmentBody.data.pickup.stateId, pickupState.id);
    assert.equal(assessmentBody.data.pickup.lgaId, pickupLga.id);
    assert.equal(assessmentBody.data.pickup.serviceZoneId, pickupZone.id);
    assert.equal(assessmentBody.data.destination.stateId, destinationState.id);
    assert.equal(assessmentBody.data.destination.lgaId, destinationLga.id);
    assert.equal(assessmentBody.data.destination.serviceZoneId, destinationZone.id);

    const uncoveredAssessmentResponse = await fetch(`${baseUrl}/address-assessment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...assessmentInput,
        destinationStateId: pickupState.id,
        destinationLgaId: uncoveredLga.id,
      }),
    });
    const uncoveredAssessmentBody = await uncoveredAssessmentResponse.json();

    assert.equal(uncoveredAssessmentResponse.status, 409);
    assert.equal(uncoveredAssessmentBody.error.code, "SERVICE_ZONE_NOT_FOUND");

    const bookingInput = {
      pickupServiceZoneId: pickupZone.id,
      destinationServiceZoneId: destinationZone.id,
      pickupStateId: pickupState.id,
      pickupLgaId: pickupLga.id,
      pickupAddress: "15 Integration Road, Ibadan",
      pickup: assessmentInput.pickup,
      destinationStateId: destinationState.id,
      destinationLgaId: destinationLga.id,
      destinationAddress: "2 Integration Avenue, Ibadan",
      destination: assessmentInput.destination,
      recipientName: "Integration Recipient",
      recipientPhone: "+2348000000000",
      packages: [{
        packageCategory: "other",
        description: "PostgreSQL integration parcel",
        weightGrams: 500,
      }],
    };

    const createResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify(bookingInput),
    });
    const createBody = await createResponse.json();

    assert.equal(createResponse.status, 201, JSON.stringify(createBody));
    assert.equal(createBody.success, true);
    assert.equal(createBody.data.status, "DRAFT");
    assert.equal(createBody.data.paymentStatus, "INITIALIZED");
    assert.equal(createBody.data.currency, "NGN");
    assert.equal(createBody.data.pickupServiceZoneId, pickupZone.id);
    assert.equal(createBody.data.destinationServiceZoneId, destinationZone.id);
    assert.equal(createBody.data.pickupStateId, pickupState.id);
    assert.equal(createBody.data.pickupLgaId, pickupLga.id);
    assert.equal(createBody.data.destinationStateId, destinationState.id);
    assert.equal(createBody.data.destinationLgaId, destinationLga.id);
    assert.equal(createBody.data.packages.length, 1);
    assert.equal(createBody.data.packages[0].packageCategory, "other");
    assert.equal(createBody.data.packages[0].weightGrams, 500);
    assert.equal(createBody.data.connectionFeeMinor, "0");
    cleanup.bookingId = createBody.data.id;

    const replayResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify(bookingInput),
    });
    const replayBody = await replayResponse.json();

    assert.equal(replayResponse.status, 200, JSON.stringify(replayBody));
    assert.equal(replayBody.data.id, createBody.data.id);
    assert.equal(replayBody.data.publicReference, createBody.data.publicReference);

    const conflictResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify({
        ...bookingInput,
        recipientName: "Different Recipient",
      }),
    });
    const conflictBody = await conflictResponse.json();

    assert.equal(conflictResponse.status, 409);
    assert.equal(conflictBody.error.code, "IDEMPOTENCY_CONFLICT");

    const persistedCount = await prisma.parcelBooking.count({
      where: { senderId: sender.id, idempotencyKey },
    });
    assert.equal(persistedCount, 1);

    const quoteResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes`, {
      method: "POST",
      headers,
      body: JSON.stringify({ expiresInMinutes: 15 }),
    });
    const quoteBody = await quoteResponse.json();

    assert.equal(quoteResponse.status, 201, JSON.stringify(quoteBody));
    assert.equal(quoteBody.success, true);
    assert.equal(quoteBody.data.assessment.status, "QUOTED");
    assert.equal(quoteBody.data.assessment.routeMode, "END_TO_END");
    assert.equal(quoteBody.data.options.length, 1);
    assert.equal(quoteBody.data.quote.status, "OFFERED");
    assert.equal(quoteBody.data.quote.totalCustomerChargeMinor, "10500");
    assert.equal(quoteBody.data.quote.platformChargeMinor, "500");
    assert.equal("driverPayoutMinor" in quoteBody.data.quote, false);

    const quoteId = quoteBody.data.quote.id;
    const listQuotesResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes`, { headers });
    const listQuotesBody = await listQuotesResponse.json();
    assert.equal(listQuotesResponse.status, 200);
    assert.equal(listQuotesBody.data.items.length, 1);
    assert.equal(listQuotesBody.data.currentOptions[0].id, quoteId);

    const acceptResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes/${quoteId}/accept`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    const acceptBody = await acceptResponse.json();

    assert.equal(acceptResponse.status, 200, JSON.stringify(acceptBody));
    assert.equal(acceptBody.success, true);
    assert.equal(acceptBody.data.quote.status, "ACCEPTED");
    assert.equal(acceptBody.data.booking.status, "AWAITING_PARTNER_ASSIGNMENT");
    assert.equal(acceptBody.data.booking.customerPayableMinor, "10500");
    assert.equal(acceptBody.data.deliveryPlan.routeMode, "END_TO_END");
    assert.equal(acceptBody.data.deliveryPlan.legs.length, 1);
    assert.equal(acceptBody.data.deliveryPlan.legs[0].type, "INTERSTATE_TRANSPORT");

    const [persistedQuote, persistedBooking, persistedLegs, acceptedEvents] = await Promise.all([
      prisma.shipmentQuote.findUnique({ where: { id: quoteId } }),
      prisma.parcelBooking.findUnique({ where: { id: createBody.data.id } }),
      prisma.deliveryLeg.findMany({ where: { parcelBookingId: createBody.data.id } }),
      prisma.bookingEvent.findMany({
        where: { parcelBookingId: createBody.data.id, eventType: "CUSTOMER_SHIPMENT_QUOTE_ACCEPTED" },
      }),
    ]);
    assert.equal(persistedQuote.status, "ACCEPTED");
    assert.equal(persistedQuote.acceptedByUserId, sender.id);
    assert.equal(persistedBooking.status, "AWAITING_PARTNER_ASSIGNMENT");
    assert.equal(persistedBooking.customerPayableMinor, 10500n);
    assert.equal(persistedBooking.pricingSnapshot.quoteId, quoteId);
    assert.equal(persistedLegs.length, 1);
    assert.equal(persistedLegs[0].type, "INTERSTATE_TRANSPORT");
    assert.equal(acceptedEvents.length, 1);
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    try {
      const persistedBooking = await prisma.parcelBooking.findUnique({ where: { idempotencyKey } });
      if (persistedBooking) cleanup.bookingId = persistedBooking.id;
      if (cleanup.bookingId) {
        await prisma.bookingEvent.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.deliveryLeg.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.shipmentQuote.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.parcelBookingPackage.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.parcelBooking.deleteMany({ where: { id: cleanup.bookingId } });
      }
      if (cleanup.senderId) {
        await prisma.notification.deleteMany({ where: { userId: cleanup.senderId } });
      }
      if (cleanup.zoneIds.length) {
        await prisma.serviceZone.deleteMany({ where: { id: { in: cleanup.zoneIds } } });
      }
      if (cleanup.lgaIds.length) {
        await prisma.lGA.deleteMany({ where: { id: { in: cleanup.lgaIds } } });
      }
      if (cleanup.stateIds.length) {
        await prisma.state.deleteMany({ where: { id: { in: cleanup.stateIds } } });
      }
      if (cleanup.countryId) {
        await prisma.country.deleteMany({ where: { id: cleanup.countryId } });
      }
      if (cleanup.senderId) {
        await prisma.user.deleteMany({ where: { id: cleanup.senderId } });
      }
    } finally {
      await prisma.$disconnect();
    }
  }
});
