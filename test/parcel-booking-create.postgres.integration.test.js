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
    stateId: null,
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

    const state = await prisma.state.create({
      data: {
        countryId: country.id,
        code: `OY-${suffix}`,
        name: `Oyo Integration ${suffix}`,
        isActive: true,
      },
    });
    cleanup.stateId = state.id;

    const [pickupLga, destinationLga, uncoveredLga] = await Promise.all([
      prisma.lGA.create({ data: { stateId: state.id, code: `IBN-${suffix}`, name: `Ibadan North ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: state.id, code: `IBNW-${suffix}`, name: `Ibadan North West ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: state.id, code: `IBSE-${suffix}`, name: `Ibadan South East ${suffix}` } }),
    ]);
    cleanup.lgaIds = [pickupLga.id, destinationLga.id, uncoveredLga.id];

    const [pickupZone, destinationZone] = await Promise.all([
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
          code: `PICK-${suffix}`,
          name: `Parcel Pickup ${suffix}`,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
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
      pickupStateId: state.id,
      pickupLgaId: pickupLga.id,
      destination: { latitude: 7.4011, longitude: 3.9175 },
      destinationStateId: state.id,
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
    assert.equal(assessmentBody.data.pickup.stateId, state.id);
    assert.equal(assessmentBody.data.pickup.lgaId, pickupLga.id);
    assert.equal(assessmentBody.data.pickup.serviceZoneId, pickupZone.id);
    assert.equal(assessmentBody.data.destination.stateId, state.id);
    assert.equal(assessmentBody.data.destination.lgaId, destinationLga.id);
    assert.equal(assessmentBody.data.destination.serviceZoneId, destinationZone.id);

    const uncoveredAssessmentResponse = await fetch(`${baseUrl}/address-assessment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...assessmentInput,
        destinationLgaId: uncoveredLga.id,
      }),
    });
    const uncoveredAssessmentBody = await uncoveredAssessmentResponse.json();

    assert.equal(uncoveredAssessmentResponse.status, 409);
    assert.equal(uncoveredAssessmentBody.error.code, "SERVICE_ZONE_NOT_FOUND");

    const bookingInput = {
      pickupServiceZoneId: pickupZone.id,
      destinationServiceZoneId: destinationZone.id,
      pickupStateId: state.id,
      pickupLgaId: pickupLga.id,
      pickupAddress: "15 Integration Road, Ibadan",
      pickup: assessmentInput.pickup,
      destinationStateId: state.id,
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
    assert.equal(createBody.data.pickupStateId, state.id);
    assert.equal(createBody.data.pickupLgaId, pickupLga.id);
    assert.equal(createBody.data.destinationStateId, state.id);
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
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    try {
      if (cleanup.bookingId) {
        await prisma.bookingEvent.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
        await prisma.parcelBooking.deleteMany({ where: { id: cleanup.bookingId } });
      }
      if (cleanup.senderId) {
        const notifications = await prisma.notification.findMany({
          where: { userId: cleanup.senderId },
          select: { id: true },
        });
        const notificationIds = notifications.map(item => item.id);
        if (notificationIds.length) {
          await prisma.outboxJob.deleteMany({ where: { notificationId: { in: notificationIds } } });
        }
        await prisma.notification.deleteMany({ where: { userId: cleanup.senderId } });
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
