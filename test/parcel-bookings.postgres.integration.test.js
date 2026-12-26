import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { PrismaClient } from "@prisma/client";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "1";

test("PostgreSQL parcel read routes enforce sender ownership and idempotency recovery", {
  skip: !enabled,
}, async () => {
  const [{ createParcelBookingsRouter }, { errorHandler }] = await Promise.all([
    import("../src/modules/parcels/parcel-bookings.routes.js"),
    import("../src/shared/http/error-handler.js"),
  ]);
  const prisma = new PrismaClient();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
  const senderEmail = `parcel.integration.${suffix.toLowerCase()}@example.invalid`;
  const otherEmail = `parcel.integration.other.${suffix.toLowerCase()}@example.invalid`;
  const idempotencyKey = `parcel-recovery-integration-${suffix}`;
  const cleanup = {
    bookingId: null,
    zoneIds: [],
    stateId: null,
    countryId: null,
    userIds: [],
  };
  let server;

  try {
    await prisma.$connect();

    const country = await prisma.country.create({
      data: { code: `T${suffix.slice(0, 2)}`, name: `Integration Country ${suffix}`, isActive: true },
    });
    cleanup.countryId = country.id;

    const state = await prisma.state.create({
      data: {
        countryId: country.id,
        code: `TST-${suffix}`,
        name: `Integration State ${suffix}`,
        isActive: true,
      },
    });
    cleanup.stateId = state.id;

    const [pickupZone, destinationZone] = await Promise.all([
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
          code: `PICK-${suffix}`,
          name: `Integration Pickup Zone ${suffix}`,
          isActive: false,
        },
      }),
      prisma.serviceZone.create({
        data: {
          stateId: state.id,
          code: `DEST-${suffix}`,
          name: `Integration Destination Zone ${suffix}`,
          isActive: false,
        },
      }),
    ]);
    cleanup.zoneIds = [pickupZone.id, destinationZone.id];

    const sender = await prisma.user.create({
      data: {
        fullName: "Parcel Integration Sender",
        email: senderEmail,
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
      },
    });
    cleanup.userIds.push(sender.id);

    const otherSender = await prisma.user.create({
      data: {
        fullName: "Parcel Integration Other Sender",
        email: otherEmail,
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
      },
    });
    cleanup.userIds.push(otherSender.id);

    const booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `LH-IT-${suffix}`,
        idempotencyKey,
        idempotencyPayloadHash: "c".repeat(64),
        senderId: sender.id,
        pickupServiceZoneId: pickupZone.id,
        destinationServiceZoneId: destinationZone.id,
        pickupAddress: "Integration pickup address",
        pickupLatitude: 6.5244,
        pickupLongitude: 3.3792,
        destinationAddress: "Integration destination address",
        destinationLatitude: 6.6018,
        destinationLongitude: 3.3515,
        recipientName: "Integration Recipient",
        recipientPhone: "+2348000000000",
        connectionFeeMinor: 0n,
        pricingSnapshot: { status: "AWAITING_ROUTE_QUOTE" },
      },
    });
    cleanup.bookingId = booking.id;

    const app = express();
    app.use(express.json());
    app.use("/api/v1/parcel-bookings", createParcelBookingsRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = {
          id: req.get("x-test-user-id"),
          role: "CUSTOMER",
        };
        next();
      },
    }));
    app.use(errorHandler);

    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", resolve);
    });
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1/parcel-bookings`;

    const recoveryResponse = await fetch(`${baseUrl}/idempotency-recovery`, {
      headers: {
        "x-test-user-id": sender.id,
        "idempotency-key": idempotencyKey,
      },
    });
    const recoveryBody = await recoveryResponse.json();

    assert.equal(recoveryResponse.status, 200);
    assert.equal(recoveryResponse.headers.get("cache-control"), "no-store");
    assert.equal(recoveryBody.success, true);
    assert.equal(recoveryBody.data.id, booking.id);
    assert.equal(recoveryBody.data.publicReference, booking.publicReference);
    assert.equal("idempotencyKey" in recoveryBody.data, false);
    assert.equal("idempotencyPayloadHash" in recoveryBody.data, false);

    const trackingResponse = await fetch(`${baseUrl}/${booking.id}/tracking`, {
      headers: { "x-test-user-id": sender.id },
    });
    const trackingBody = await trackingResponse.json();

    assert.equal(trackingResponse.status, 200, JSON.stringify(trackingBody));
    assert.equal(trackingBody.success, true);
    assert.equal(trackingBody.data.booking.id, booking.id);
    assert.equal(trackingBody.data.route.mode, null);
    assert.deepEqual(trackingBody.data.legs, []);
    assert.deepEqual(trackingBody.data.events, []);
    assert.deepEqual(trackingBody.data.custodyEvents, []);

    const foreignRecoveryResponse = await fetch(`${baseUrl}/idempotency-recovery`, {
      headers: {
        "x-test-user-id": otherSender.id,
        "idempotency-key": idempotencyKey,
      },
    });
    const foreignRecoveryBody = await foreignRecoveryResponse.json();

    assert.equal(foreignRecoveryResponse.status, 404);
    assert.equal(foreignRecoveryBody.success, false);
    assert.equal(foreignRecoveryBody.error.code, "NOT_FOUND");

    const foreignTrackingResponse = await fetch(`${baseUrl}/${booking.id}/tracking`, {
      headers: { "x-test-user-id": otherSender.id },
    });
    const foreignTrackingBody = await foreignTrackingResponse.json();

    assert.equal(foreignTrackingResponse.status, 404);
    assert.equal(foreignTrackingBody.success, false);
    assert.equal(foreignTrackingBody.error.code, "NOT_FOUND");

    const foreignBookingResponse = await fetch(`${baseUrl}/${booking.id}`, {
      headers: { "x-test-user-id": otherSender.id },
    });
    const foreignBookingBody = await foreignBookingResponse.json();

    assert.equal(foreignBookingResponse.status, 403);
    assert.equal(foreignBookingBody.success, false);
    assert.equal(foreignBookingBody.error.code, "FORBIDDEN");

    const malformedKeyResponse = await fetch(`${baseUrl}/idempotency-recovery`, {
      headers: {
        "x-test-user-id": sender.id,
        "idempotency-key": "short",
      },
    });
    const malformedKeyBody = await malformedKeyResponse.json();

    assert.equal(malformedKeyResponse.status, 400);
    assert.equal(malformedKeyBody.error.code, "VALIDATION_ERROR");
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    if (cleanup.bookingId) {
      await prisma.parcelBooking.deleteMany({ where: { id: cleanup.bookingId } });
    }
    if (cleanup.zoneIds.length) {
      await prisma.serviceZone.deleteMany({ where: { id: { in: cleanup.zoneIds } } });
    }
    if (cleanup.stateId) {
      await prisma.state.deleteMany({ where: { id: cleanup.stateId } });
    }
    if (cleanup.countryId) {
      await prisma.country.deleteMany({ where: { id: cleanup.countryId } });
    }
    if (cleanup.userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
    }
    await prisma.$disconnect();
  }
});
