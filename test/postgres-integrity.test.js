import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createDriverAssignmentExpiryWorker } from "../src/shared/jobs/driver-assignment-expiry.service.js";
import { createPaymentsRepository } from "../src/modules/payments/payments.repository.js";
import { createFinanceRepository } from "../src/modules/finance/finance.repository.js";
import { createIntegrationWebhookOperationsService } from "../src/modules/integrations/integration-webhook-operations.service.js";
import { createIntegrationQuoteService } from "../src/modules/integrations/integration-quote.service.js";
import { createHubServiceTariffsService } from "../src/modules/partner-pricing/hub-service-tariffs.service.js";
import { createPartnerPricingAdminService } from "../src/modules/partner-pricing/partner-pricing.admin.service.js";
import { createAssignmentsRepository } from "../src/modules/assignments/assignments.repository.js";

const enabled = process.env.RUN_POSTGRES_INTEGRITY_TESTS === "true";
const prisma = new PrismaClient();
test.after(async () => prisma.$disconnect());

function suffix() {
  return randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
}

test("PostgreSQL rejects a service zone whose LGA belongs to another state", { skip: !enabled }, async () => {
  const tag = suffix();
  let country;
  let originState;
  let otherState;
  let lga;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Test Country ${tag}` } });
    originState = await prisma.state.create({
      data: { countryId: country.id, code: `A${tag}`, name: `Origin State ${tag}` },
    });
    otherState = await prisma.state.create({
      data: { countryId: country.id, code: `B${tag}`, name: `Other State ${tag}` },
    });
    lga = await prisma.lGA.create({
      data: { stateId: originState.id, code: `L${tag}`, name: `Test LGA ${tag}` },
    });

    await assert.rejects(
      prisma.serviceZone.create({
        data: {
          stateId: otherState.id,
          lgaId: lga.id,
          code: `Z${tag}`,
          name: `Invalid Cross-State Zone ${tag}`,
        },
      }),
    );
  } finally {
    if (originState && otherState) {
      await prisma.serviceZone.deleteMany({ where: { stateId: { in: [originState.id, otherState.id] } } });
    }
    if (lga) await prisma.lGA.deleteMany({ where: { id: lga.id } });
    if (originState) await prisma.state.deleteMany({ where: { id: originState.id } });
    if (otherState) await prisma.state.deleteMany({ where: { id: otherState.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});

test("PostgreSQL rejects invalid booking coordinates and inconsistent accepted totals", { skip: !enabled }, async () => {
  const tag = suffix();
  let country;
  let state;
  let zone;
  let user;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Test Country ${tag}` } });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${tag}`, name: `Test State ${tag}` },
    });
    zone = await prisma.serviceZone.create({
      data: { stateId: state.id, code: `Z${tag}`, name: `Test Zone ${tag}` },
    });
    user = await prisma.user.create({ data: { fullName: `Test Sender ${tag}` } });

    await assert.rejects(
      prisma.parcelBooking.create({
        data: {
          publicReference: `TEST-${tag}`,
          senderId: user.id,
          pickupServiceZoneId: zone.id,
          destinationServiceZoneId: zone.id,
          pickupAddress: "Invalid test coordinate",
          pickupLatitude: 999,
          pickupLongitude: 3.4,
          destinationAddress: "Test destination",
          destinationLatitude: 6.5,
          destinationLongitude: 3.4,
          recipientName: "Test Recipient",
          recipientPhone: "+2348000000000",
          parcelCategory: "DOCUMENT",
          parcelSize: "SMALL",
          connectionFeeMinor: 300n,
          pricingSnapshot: {},
        },
      }),
    );

    await assert.rejects(
      prisma.parcelBooking.create({
        data: {
          publicReference: `TOTAL-${tag}`,
          senderId: user.id,
          pickupServiceZoneId: zone.id,
          destinationServiceZoneId: zone.id,
          pickupAddress: "Test pickup",
          pickupLatitude: 6.5,
          pickupLongitude: 3.4,
          destinationAddress: "Test destination",
          destinationLatitude: 6.6,
          destinationLongitude: 3.5,
          recipientName: "Test Recipient",
          recipientPhone: "+2348000000000",
          parcelCategory: "DOCUMENT",
          parcelSize: "SMALL",
          driverFareMinor: 4000n,
          connectionFeeMinor: 300n,
          otherChargesMinor: 0n,
          customerPayableMinor: 9999n,
          pricingSnapshot: {},
        },
      }),
    );
  } finally {
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (user) await prisma.user.deleteMany({ where: { id: user.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});

test("PostgreSQL enforces split allocation and payment reservation integrity", { skip: !enabled }, async () => {
  const tag = suffix();
  let country;
  let state;
  let zone;
  let sender;
  let driverUser;
  let driverProfile;
  let booking;
  let settlementAccount;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Test Country ${tag}` } });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${tag}`, name: `Test State ${tag}` },
    });
    zone = await prisma.serviceZone.create({
      data: { stateId: state.id, code: `Z${tag}`, name: `Test Zone ${tag}` },
    });
    sender = await prisma.user.create({ data: { fullName: `Test Sender ${tag}` } });
    driverUser = await prisma.user.create({ data: { fullName: `Test Driver ${tag}` } });
    driverProfile = await prisma.driverProfile.create({ data: { userId: driverUser.id } });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `SPLIT-${tag}`,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        pickupAddress: "Test pickup",
        pickupLatitude: 6.5,
        pickupLongitude: 3.4,
        destinationAddress: "Test destination",
        destinationLatitude: 6.6,
        destinationLongitude: 3.5,
        recipientName: "Test Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        connectionFeeMinor: 300n,
        pricingSnapshot: {},
      },
    });
    settlementAccount = await prisma.driverSettlementAccount.create({
      data: {
        driverProfileId: driverProfile.id,
        externalAccountRef: `TEST-${tag}`,
      },
    });

    await assert.rejects(
      prisma.paymentAttempt.create({
        data: {
          parcelBookingId: booking.id,
          idempotencyKey: `SPLIT-KEY-${tag}`,
          amountMinor: 4300n,
          driverAllocationMinor: 4000n,
          platformAllocationMinor: 200n,
          driverSettlementAccountId: settlementAccount.id,
          splitConfigurationSnapshot: { version: 1, purpose: "integrity-test" },
        },
      }),
    );

    await assert.rejects(
      prisma.driverAssignment.create({
        data: {
          parcelBookingId: booking.id,
          driverProfileId: driverProfile.id,
          agreedFareMinor: 4000n,
        },
      }),
    );
  } finally {
    if (booking) {
      await prisma.driverAssignment.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.paymentAttempt.deleteMany({ where: { parcelBookingId: booking.id } });
    }
    if (settlementAccount) {
      await prisma.driverSettlementAccount.deleteMany({ where: { id: settlementAccount.id } });
    }
    if (booking) await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    if (driverProfile) await prisma.driverProfile.deleteMany({ where: { id: driverProfile.id } });
    const userIds = [sender?.id, driverUser?.id].filter(Boolean);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});

test("PostgreSQL integrity tests are explicitly gated outside the disposable CI database", { skip: enabled }, () => {
  assert.equal(enabled, false);
});


test("PostgreSQL serializes concurrent active assignment reservations by booking and driver", { skip: !enabled }, async () => {
  const tag = suffix();
  const now = new Date();
  const paymentExpiresAt = new Date(now.getTime() + 15 * 60_000);
  let country;
  let state;
  let zone;
  let sender;
  let driverUserA;
  let driverUserB;
  let driverA;
  let driverB;
  let bookingA;
  let bookingB;
  let legA;
  let legB;

  const createReservation = ({ bookingId, legId, driverProfileId }) => prisma.driverAssignment.create({
    data: {
      parcelBookingId: bookingId,
      deliveryLegId: legId,
      driverProfileId,
      status: "AWAITING_PAYMENT",
      agreedFareMinor: 1000n,
      reservedAt: now,
      paymentExpiresAt,
    },
  });

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Reservation Test Country ${tag}` } });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${tag}`, name: `Reservation Test State ${tag}` },
    });
    zone = await prisma.serviceZone.create({
      data: { stateId: state.id, code: `Z${tag}`, name: `Reservation Test Zone ${tag}` },
    });
    sender = await prisma.user.create({ data: { fullName: `Reservation Sender ${tag}` } });
    driverUserA = await prisma.user.create({ data: { fullName: `Reservation Driver A ${tag}` } });
    driverUserB = await prisma.user.create({ data: { fullName: `Reservation Driver B ${tag}` } });
    driverA = await prisma.driverProfile.create({ data: { userId: driverUserA.id } });
    driverB = await prisma.driverProfile.create({ data: { userId: driverUserB.id } });

    const createBooking = (reference) => prisma.parcelBooking.create({
      data: {
        publicReference: reference,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        pickupAddress: "Reservation test pickup",
        pickupLatitude: 6.5,
        pickupLongitude: 3.4,
        destinationAddress: "Reservation test destination",
        destinationLatitude: 6.6,
        destinationLongitude: 3.5,
        recipientName: "Reservation Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        connectionFeeMinor: 300n,
        pricingSnapshot: {},
      },
    });
    bookingA = await createBooking(`RACE-A-${tag}`);
    bookingB = await createBooking(`RACE-B-${tag}`);

    const createLeg = (bookingId) => prisma.deliveryLeg.create({
      data: {
        parcelBookingId: bookingId,
        sequence: 1,
        type: "LOCAL_PICKUP",
        status: "READY_FOR_ASSIGNMENT",
        originServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
      },
    });
    legA = await createLeg(bookingA.id);
    legB = await createLeg(bookingB.id);

    // Two different drivers race to reserve the same booking/leg.
    // The booking-level partial unique index must permit exactly one winner.
    const bookingRace = await Promise.allSettled([
      createReservation({ bookingId: bookingA.id, legId: legA.id, driverProfileId: driverA.id }),
      createReservation({ bookingId: bookingA.id, legId: legA.id, driverProfileId: driverB.id }),
    ]);
    const bookingRaceWinners = bookingRace.filter((result) => result.status === "fulfilled");
    const bookingRaceLosers = bookingRace.filter((result) => result.status === "rejected");
    assert.equal(bookingRaceWinners.length, 1);
    assert.equal(bookingRaceLosers.length, 1);
    assert.equal(bookingRaceLosers[0].reason.code, "P2002");
    assert.equal(await prisma.driverAssignment.count({
      where: { parcelBookingId: bookingA.id, status: "AWAITING_PAYMENT" },
    }), 1);
    assert.equal(await prisma.driverAssignment.count({
      where: { deliveryLegId: legA.id, status: "AWAITING_PAYMENT" },
    }), 1);

    await prisma.driverAssignment.deleteMany({ where: { parcelBookingId: bookingA.id } });

    // One driver races to reserve two different bookings/legs.
    // The driver-level partial unique index must permit exactly one winner.
    const driverRace = await Promise.allSettled([
      createReservation({ bookingId: bookingA.id, legId: legA.id, driverProfileId: driverA.id }),
      createReservation({ bookingId: bookingB.id, legId: legB.id, driverProfileId: driverA.id }),
    ]);
    const driverRaceWinners = driverRace.filter((result) => result.status === "fulfilled");
    const driverRaceLosers = driverRace.filter((result) => result.status === "rejected");
    assert.equal(driverRaceWinners.length, 1);
    assert.equal(driverRaceLosers.length, 1);
    assert.equal(driverRaceLosers[0].reason.code, "P2002");
    assert.equal(await prisma.driverAssignment.count({
      where: { driverProfileId: driverA.id, status: "AWAITING_PAYMENT" },
    }), 1);
  } finally {
    const bookingIds = [bookingA?.id, bookingB?.id].filter(Boolean);
    if (bookingIds.length) await prisma.driverAssignment.deleteMany({ where: { parcelBookingId: { in: bookingIds } } });
    const legIds = [legA?.id, legB?.id].filter(Boolean);
    if (legIds.length) await prisma.deliveryLeg.deleteMany({ where: { id: { in: legIds } } });
    if (bookingIds.length) await prisma.parcelBooking.deleteMany({ where: { id: { in: bookingIds } } });
    const driverIds = [driverA?.id, driverB?.id].filter(Boolean);
    if (driverIds.length) await prisma.driverProfile.deleteMany({ where: { id: { in: driverIds } } });
    const userIds = [sender?.id, driverUserA?.id, driverUserB?.id].filter(Boolean);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("payment initialization and unpaid-reservation expiry serialize on the assignment row", { skip: !enabled }, async () => {
  const tag = suffix();
  const now = new Date();
  const paymentExpiresAt = new Date(now.getTime() + 60_000);
  const expiryClock = new Date(now.getTime() + 61_000);
  let country;
  let state;
  let zone;
  let sender;
  let driverUser;
  let driverProfile;
  let booking;
  let leg;
  let offer;
  let assignment;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Expiry Race Country ${tag}` } });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${tag}`, name: `Expiry Race State ${tag}` },
    });
    zone = await prisma.serviceZone.create({
      data: { stateId: state.id, code: `Z${tag}`, name: `Expiry Race Zone ${tag}` },
    });
    sender = await prisma.user.create({ data: { fullName: `Expiry Race Sender ${tag}` } });
    driverUser = await prisma.user.create({ data: { fullName: `Expiry Race Driver ${tag}` } });
    driverProfile = await prisma.driverProfile.create({ data: { userId: driverUser.id } });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `EXPIRY-RACE-${tag}`,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        status: "AWAITING_PAYMENT",
        paymentStatus: "INITIALIZED",
        pickupAddress: "Expiry race pickup",
        pickupLatitude: 6.5,
        pickupLongitude: 3.4,
        destinationAddress: "Expiry race destination",
        destinationLatitude: 6.6,
        destinationLongitude: 3.5,
        recipientName: "Expiry Race Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        driverFareMinor: 1000n,
        connectionFeeMinor: 300n,
        customerPayableMinor: 1300n,
        pricingSnapshot: {},
      },
    });
    leg = await prisma.deliveryLeg.create({
      data: {
        parcelBookingId: booking.id,
        sequence: 1,
        type: "DIRECT",
        status: "AWAITING_PAYMENT",
        originServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
      },
    });
    offer = await prisma.deliveryLegOffer.create({
      data: {
        deliveryLegId: leg.id,
        driverProfileId: driverProfile.id,
        status: "ACCEPTED",
        proposedFareMinor: 1000n,
        currency: "NGN",
        expiresAt: paymentExpiresAt,
        respondedAt: now,
      },
    });
    assignment = await prisma.driverAssignment.create({
      data: {
        parcelBookingId: booking.id,
        deliveryLegId: leg.id,
        driverProfileId: driverProfile.id,
        status: "AWAITING_PAYMENT",
        agreedFareMinor: 1000n,
        currency: "NGN",
        reservedAt: now,
        paymentExpiresAt,
      },
    });

    const expiryWorker = createDriverAssignmentExpiryWorker({
      prismaClient: prisma,
      clock: () => expiryClock,
    });
    const paymentsRepository = createPaymentsRepository(prisma);
    const [expiryResult, paymentResult] = await Promise.allSettled([
      expiryWorker.runOnce(),
      paymentsRepository.createAttempt({
        parcelBookingId: booking.id,
        provider: "PAYSTACK",
        providerReference: `EXPIRY-RACE-${tag}`,
        idempotencyKey: `EXPIRY-RACE-KEY-${tag}`,
        status: "INITIALIZED",
        amountMinor: 1300n,
        currency: "NGN",
      }),
    ]);

    const finalAssignment = await prisma.driverAssignment.findUnique({ where: { id: assignment.id } });
    const finalLeg = await prisma.deliveryLeg.findUnique({ where: { id: leg.id } });
    const attempts = await prisma.paymentAttempt.findMany({ where: { parcelBookingId: booking.id } });

    if (finalAssignment.status === "FAILED") {
      assert.equal(paymentResult.status, "rejected");
      assert.equal(paymentResult.reason.code, "ASSIGNMENT_RESERVATION_EXPIRED");
      assert.equal(finalLeg.status, "READY_FOR_ASSIGNMENT");
      assert.equal(attempts.length, 0);
    } else {
      assert.equal(finalAssignment.status, "AWAITING_PAYMENT");
      assert.equal(paymentResult.status, "fulfilled");
      assert.equal(finalLeg.status, "AWAITING_PAYMENT");
      assert.equal(attempts.length, 1);
    }
    assert.ok(expiryResult.status === "fulfilled");
  } finally {
    if (assignment) await prisma.driverAssignment.deleteMany({ where: { id: assignment.id } });
    if (offer) await prisma.deliveryLegOffer.deleteMany({ where: { id: offer.id } });
    if (leg) await prisma.deliveryLeg.deleteMany({ where: { id: leg.id } });
    if (booking) {
      await prisma.paymentAttempt.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    }
    if (driverProfile) await prisma.driverProfile.deleteMany({ where: { id: driverProfile.id } });
    const userIds = [sender?.id, driverUser?.id].filter(Boolean);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});
test("PostgreSQL enforces integration-owned booking identity and normalized package constraints", { skip: !enabled }, async () => {
  const tag = suffix();
  let country; let state; let zone; let client; let booking; let dualOwnerUser;

  const bookingData = (overrides = {}) => ({
    publicReference: `INTEGRATION-${tag}`, integrationClientId: client.id,
    pickupServiceZoneId: zone.id, destinationServiceZoneId: zone.id,
    pickupAddress: "Integration test pickup", pickupLatitude: 6.5, pickupLongitude: 3.4,
    destinationAddress: "Integration test destination", destinationLatitude: 6.6, destinationLongitude: 3.5,
    recipientName: "Integration Recipient", recipientPhone: "+2348000000000",
    parcelCategory: null, parcelSize: null, connectionFeeMinor: 0n,
    pricingSnapshot: { source: "integration-test" }, ...overrides,
  });

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Integration Test Country ${tag}` } });
    state = await prisma.state.create({ data: { countryId: country.id, code: `S${tag}`, name: `Integration Test State ${tag}` } });
    zone = await prisma.serviceZone.create({ data: { stateId: state.id, code: `Z${tag}`, name: `Integration Test Zone ${tag}` } });
    client = await prisma.integrationClient.create({ data: { code: `TEST_CLIENT_${tag}`, name: `Integration Test Client ${tag}` } });

    booking = await prisma.parcelBooking.create({ data: bookingData() });
    assert.equal(booking.senderId, null);
    assert.equal(booking.integrationClientId, client.id);
    assert.equal(booking.parcelCategory, null);
    assert.equal(booking.parcelSize, null);

    await prisma.parcelBookingPackage.create({
      data: {
        parcelBookingId: booking.id, packageSequence: 0, externalPackageRef: "package-A", packageCategory: "carton",
        weightGrams: 1200, lengthMm: 300, widthMm: 200, heightMm: 100,
        declaredValueMinor: 50000n, assessmentStatus: "DECLARED",
        assessmentSource: "INTEGRATOR_DECLARED", assessmentConfidence: 0.92,
      },
    });

    await assert.rejects(prisma.parcelBooking.create({
      data: bookingData({ publicReference: `OWNERLESS-${tag}`, integrationClientId: null }),
    }));
    await assert.rejects(prisma.parcelBooking.create({
      data: bookingData({
        publicReference: `DUAL-OWNER-${tag}`,
        senderId: (dualOwnerUser = await prisma.user.create({ data: { fullName: `Dual Owner User ${tag}` } })).id,
      }),
    }));
    await assert.rejects(prisma.parcelBookingPackage.create({
      data: { parcelBookingId: booking.id, packageSequence: 1, externalPackageRef: "bad-weight", packageCategory: "carton", weightGrams: 0 },
    }));
    await assert.rejects(prisma.parcelBookingPackage.create({
      data: { parcelBookingId: booking.id, packageSequence: 2, externalPackageRef: "bad-value", packageCategory: "carton", declaredValueMinor: -1n },
    }));
    await assert.rejects(prisma.parcelBookingPackage.create({
      data: { parcelBookingId: booking.id, packageSequence: 3, externalPackageRef: "bad-confidence", packageCategory: "carton", assessmentConfidence: 1.01 },
    }));
  } finally {
    if (booking) await prisma.parcelBookingPackage.deleteMany({ where: { parcelBookingId: booking.id } });
    if (booking) await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    if (client) await prisma.integrationClient.deleteMany({ where: { id: client.id } });
    if (dualOwnerUser) await prisma.user.deleteMany({ where: { id: dualOwnerUser.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("PostgreSQL enforces concurrent integration idempotency and external-reference uniqueness and rolls back both atomically", { skip: !enabled }, async () => {
  const tag = suffix();
  let client;
  const operation = "integration.shipment.create";
  const idempotencyKey = `shipment-${tag}`;
  const externalReference = `ORDER-${tag}`;

  try {
    client = await prisma.integrationClient.create({
      data: { code: `test-${tag.toLowerCase()}`, name: `Integration Test ${tag}`, scopes: ["shipments:write"] },
    });

    const idempotencyWrites = await Promise.allSettled([
      prisma.integrationIdempotencyRecord.create({
        data: { clientId: client.id, operation, idempotencyKey, payloadHash: "hash-a" },
      }),
      prisma.integrationIdempotencyRecord.create({
        data: { clientId: client.id, operation, idempotencyKey, payloadHash: "hash-b" },
      }),
    ]);
    assert.equal(idempotencyWrites.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(idempotencyWrites.filter(result => result.status === "rejected" && result.reason?.code === "P2002").length, 1);

    const externalReferenceWrites = await Promise.allSettled([
      prisma.integrationExternalReference.create({
        data: {
          clientId: client.id, resourceType: "SHIPMENT", externalReference,
          internalResourceType: "ParcelBooking", internalResourceId: `booking-a-${tag}`,
        },
      }),
      prisma.integrationExternalReference.create({
        data: {
          clientId: client.id, resourceType: "SHIPMENT", externalReference,
          internalResourceType: "ParcelBooking", internalResourceId: `booking-b-${tag}`,
        },
      }),
    ]);
    assert.equal(externalReferenceWrites.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(externalReferenceWrites.filter(result => result.status === "rejected" && result.reason?.code === "P2002").length, 1);

    const rollbackKey = `rollback-${tag}`;
    const rollbackReference = `ROLLBACK-${tag}`;
    await assert.rejects(
      prisma.$transaction(async tx => {
        await tx.integrationIdempotencyRecord.create({
          data: { clientId: client.id, operation, idempotencyKey: rollbackKey, payloadHash: "rollback-hash" },
        });
        await tx.integrationExternalReference.create({
          data: {
            clientId: client.id, resourceType: "SHIPMENT", externalReference: rollbackReference,
            internalResourceType: "ParcelBooking", internalResourceId: `rollback-booking-${tag}`,
          },
        });
        throw new Error("intentional transaction rollback");
      }),
      /intentional transaction rollback/,
    );

    assert.equal(await prisma.integrationIdempotencyRecord.count({
      where: { clientId: client.id, operation, idempotencyKey: rollbackKey },
    }), 0);
    assert.equal(await prisma.integrationExternalReference.count({
      where: { clientId: client.id, resourceType: "SHIPMENT", externalReference: rollbackReference },
    }), 0);
  } finally {
    if (client) {
      await prisma.integrationExternalReference.deleteMany({ where: { clientId: client.id } });
      await prisma.integrationIdempotencyRecord.deleteMany({ where: { clientId: client.id } });
      await prisma.integrationClient.deleteMany({ where: { id: client.id } });
    }
  }
});


test("PostgreSQL serializes webhook replay requests, rate-limits them, and preserves immutable event sequence", { skip: !enabled }, async () => {
  const tag = suffix();
  const now = new Date();
  let country;
  let state;
  let zone;
  let client;
  let booking;
  let endpoint;
  let event;
  let secretVersion;
  let delivery;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Webhook Replay Country ${tag}` } });
    state = await prisma.state.create({ data: { countryId: country.id, code: `S${tag}`, name: `Webhook Replay State ${tag}` } });
    zone = await prisma.serviceZone.create({ data: { stateId: state.id, code: `Z${tag}`, name: `Webhook Replay Zone ${tag}` } });
    client = await prisma.integrationClient.create({
      data: { code: `webhook-replay-${tag.toLowerCase()}`, name: `Webhook Replay Client ${tag}`, scopes: ["webhooks:manage", "webhooks:read"] },
    });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `WEBHOOK-REPLAY-${tag}`,
        integrationClientId: client.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        pickupAddress: "Webhook replay pickup",
        pickupLatitude: 6.5,
        pickupLongitude: 3.4,
        destinationAddress: "Webhook replay destination",
        destinationLatitude: 6.6,
        destinationLongitude: 3.5,
        recipientName: "Webhook Replay Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: null,
        parcelSize: null,
        connectionFeeMinor: 0n,
        pricingSnapshot: { source: "webhook-replay-integrity-test" },
      },
    });
    endpoint = await prisma.integrationWebhookEndpoint.create({
      data: {
        clientId: client.id,
        url: `https://hooks-${tag.toLowerCase()}.example.org/events`,
        eventTypes: ["shipment.created"],
      },
    });
    secretVersion = await prisma.integrationWebhookSecretVersion.create({
      data: {
        endpointId: endpoint.id,
        version: 1,
        encryptedValue: "dGVzdA==",
        iv: "MDEyMzQ1Njc4OWFi",
        authTag: "MDEyMzQ1Njc4OWFiY2RlZg==",
      },
    });
    event = await prisma.integrationShipmentEvent.create({
      data: {
        clientId: client.id,
        parcelBookingId: booking.id,
        sourceBookingEventId: `source-event-${tag}`,
        sequence: 1,
        eventType: "shipment.created",
        schemaVersion: 1,
        occurredAt: now,
        payload: { shipmentReference: booking.publicReference, status: "AWAITING_PARTNER_ASSIGNMENT" },
      },
    });
    delivery = await prisma.integrationWebhookDelivery.create({
      data: {
        eventId: event.id,
        endpointId: endpoint.id,
        secretVersion: secretVersion.version,
        status: "DEAD",
        attempts: 8,
        totalAttempts: 8,
        lastHttpStatus: 500,
        lastErrorCode: "WEBHOOK_HTTP_500",
      },
    });

    await prisma.integrationWebhookAuditEvent.createMany({
      data: Array.from({ length: 9 }, (_, index) => ({
        clientId: client.id,
        endpointId: endpoint.id,
        action: "WEBHOOK_DELIVERY_REPLAY_REQUESTED",
        metadata: { seed: index },
        createdAt: now,
      })),
    });

    const service = createIntegrationWebhookOperationsService({ prismaClient: prisma, clock: () => now });
    const requests = await Promise.allSettled([
      service.replayDeliveries({ clientId: client.id, credentialId: null, endpointId: endpoint.id, eventId: event.id }),
      service.replayDeliveries({ clientId: client.id, credentialId: null, endpointId: endpoint.id, eventId: event.id }),
    ]);

    assert.equal(requests.filter(result => result.status === "fulfilled").length, 1);
    const rejected = requests.filter(result => result.status === "rejected");
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.statusCode, 429);

    const [persistedDelivery, persistedEvent, replayAudits] = await Promise.all([
      prisma.integrationWebhookDelivery.findUnique({ where: { id: delivery.id } }),
      prisma.integrationShipmentEvent.findUnique({ where: { id: event.id } }),
      prisma.integrationWebhookAuditEvent.count({
        where: { endpointId: endpoint.id, action: "WEBHOOK_DELIVERY_REPLAY_REQUESTED" },
      }),
    ]);
    assert.equal(persistedDelivery.status, "PENDING");
    assert.equal(persistedDelivery.attempts, 0);
    assert.equal(persistedDelivery.totalAttempts, 8);
    assert.equal(persistedDelivery.replayCount, 1);
    assert.equal(persistedEvent.sequence, 1);
    assert.equal(replayAudits, 10);
  } finally {
    if (delivery) await prisma.integrationWebhookDelivery.deleteMany({ where: { id: delivery.id } });
    if (event) await prisma.integrationShipmentEvent.deleteMany({ where: { id: event.id } });
    if (endpoint) {
      await prisma.integrationWebhookAuditEvent.deleteMany({ where: { endpointId: endpoint.id } });
      if (secretVersion) await prisma.integrationWebhookSecretVersion.deleteMany({ where: { id: secretVersion.id } });
      await prisma.integrationWebhookEndpoint.deleteMany({ where: { id: endpoint.id } });
    }
    if (booking) await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    if (client) await prisma.integrationClient.deleteMany({ where: { id: client.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});

test("PostgreSQL protects execution snapshot idempotency, version uniqueness, and immutability under concurrent writes", { skip: !enabled }, async () => {
  const tag = suffix();
  let country;
  let state;
  let zone;
  let sender;
  let booking;
  let leg;

  const snapshotData = ({ idempotencyKey, payloadHash, version }) => ({
    deliveryLegId: leg.id,
    version,
    idempotencyKey,
    payloadHash,
    executorType: "PLATFORM_DRIVER",
    selectedDriverProfileId: `driver-${tag}`,
    selectedVehicleId: `vehicle-${tag}`,
    executionCostMinor: 25000n,
    currency: "NGN",
    costSource: "PLATFORM_DRIVER_PAYOUT_RULE",
    costSourceVersion: 1,
    assessmentSnapshot: { readiness: "READY", dispatchAuthorized: false },
    routeSnapshot: { version: 1, legs: [] },
    packageSnapshot: [{ id: `package-${tag}`, weightGrams: 500 }],
    selectedByUserId: sender.id,
    selectedAt: new Date(),
  });

  try {
    country = await prisma.country.create({
      data: { code: `T${tag}`, name: `Execution Snapshot Country ${tag}` },
    });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${tag}`, name: `Execution Snapshot State ${tag}` },
    });
    zone = await prisma.serviceZone.create({
      data: { stateId: state.id, code: `Z${tag}`, name: `Execution Snapshot Zone ${tag}` },
    });
    sender = await prisma.user.create({ data: { fullName: `Execution Snapshot Actor ${tag}` } });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `EXEC-SNAPSHOT-${tag}`,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        pickupAddress: "Execution snapshot test pickup",
        pickupLatitude: 6.5,
        pickupLongitude: 3.4,
        destinationAddress: "Execution snapshot test destination",
        destinationLatitude: 6.6,
        destinationLongitude: 3.5,
        recipientName: "Execution Snapshot Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        connectionFeeMinor: 300n,
        pricingSnapshot: {},
      },
    });
    leg = await prisma.deliveryLeg.create({
      data: {
        parcelBookingId: booking.id,
        sequence: 1,
        type: "LOCAL_PICKUP",
        status: "READY_FOR_ASSIGNMENT",
        originServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
      },
    });

    const concurrentWrites = await Promise.allSettled([
      prisma.deliveryLegExecutionSnapshot.create({
        data: snapshotData({
          idempotencyKey: `EXEC-SNAPSHOT-KEY-A-${tag}`,
          payloadHash: "payload-a",
          version: 1,
        }),
      }),
      prisma.deliveryLegExecutionSnapshot.create({
        data: snapshotData({
          idempotencyKey: `EXEC-SNAPSHOT-KEY-B-${tag}`,
          payloadHash: "payload-b",
          version: 1,
        }),
      }),
    ]);
    assert.equal(concurrentWrites.filter(result => result.status === "fulfilled").length, 1);
    const versionConflict = concurrentWrites.find(result => result.status === "rejected");
    assert.equal(versionConflict?.reason?.code, "P2002");
    assert.equal(await prisma.deliveryLegExecutionSnapshot.count({ where: { deliveryLegId: leg.id } }), 1);

    const secondVersion = await prisma.deliveryLegExecutionSnapshot.create({
      data: snapshotData({
        idempotencyKey: `EXEC-SNAPSHOT-KEY-V2-${tag}`,
        payloadHash: "payload-v2",
        version: 2,
      }),
    });
    assert.equal(secondVersion.version, 2);

    await assert.rejects(
      prisma.deliveryLegExecutionSnapshot.update({
        where: { id: secondVersion.id },
        data: { executionCostMinor: 26000n },
      }),
    );
    await assert.rejects(
      prisma.deliveryLegExecutionSnapshot.delete({ where: { id: secondVersion.id } }),
    );
    assert.equal(await prisma.deliveryLegExecutionSnapshot.count({ where: { deliveryLegId: leg.id } }), 2);
    assert.equal(
      (await prisma.deliveryLegExecutionSnapshot.findUnique({ where: { id: secondVersion.id } })).executionCostMinor,
      25000n,
    );
  } finally {
    if (leg) {
      await prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe('ALTER TABLE "delivery_leg_execution_snapshots" DISABLE TRIGGER "delivery_leg_execution_snapshots_immutable"');
        await tx.deliveryLegExecutionSnapshot.deleteMany({ where: { deliveryLegId: leg.id } });
        await tx.$executeRawUnsafe('ALTER TABLE "delivery_leg_execution_snapshots" ENABLE TRIGGER "delivery_leg_execution_snapshots_immutable"');
      });
    }
    if (leg) await prisma.deliveryLeg.deleteMany({ where: { id: leg.id } });
    if (booking) await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    if (sender) await prisma.user.deleteMany({ where: { id: sender.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("PostgreSQL allows only one concurrent integration quote acceptance", { skip: !enabled }, async () => {
  const tag = suffix();
  const now = new Date();
  const service = createIntegrationQuoteService({
    prismaClient: prisma,
    clock: () => now,
    // This test isolates concurrent quote acceptance. Coordinate-to-zone and
    // canonical-boundary verification are exercised in dedicated geography tests.
    resolveServiceZones: async (_tx, { pickupZoneHint, destinationZoneHint }) => ({
      pickupServiceZoneId: pickupZoneHint,
      destinationServiceZoneId: destinationZoneHint,
    }),
  });
  let country;
  let state;
  let destinationState;
  let originZone;
  let destinationZone;
  let client;
  let agreement;
  let partner;
  let partnerAgreement;
  let rateCard;
  let pricingRule;
  let quoteSessionId;

  try {
    country = await prisma.country.create({
      data: { code: `T${tag}`, name: `Quote Race Country ${tag}`, isActive: true },
    });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `O${tag}`, name: `Quote Race Origin State ${tag}`, isActive: true },
    });
    destinationState = await prisma.state.create({
      data: { countryId: country.id, code: `D${tag}`, name: `Quote Race Destination State ${tag}`, isActive: true },
    });
    const polygon = (west, east) => ({
      type: "Polygon",
      coordinates: [[[west, 6.0], [east, 6.0], [east, 7.0], [west, 7.0], [west, 6.0]]],
    });
    originZone = await prisma.serviceZone.create({
      data: {
        stateId: state.id, code: `O${tag}`, name: `Quote Race Origin ${tag}`,
        isActive: true, boundaryGeoJson: polygon(3.0, 3.5),
      },
    });
    destinationZone = await prisma.serviceZone.create({
      data: {
        stateId: destinationState.id, code: `D${tag}`, name: `Quote Race Destination ${tag}`,
        isActive: true, boundaryGeoJson: polygon(3.6, 4.1),
      },
    });
    await prisma.serviceAvailability.createMany({
      data: [originZone, destinationZone].map(zone => ({
        serviceZoneId: zone.id, serviceType: "PARCEL_DELIVERY", isEnabled: true,
      })),
    });
    client = await prisma.integrationClient.create({
      data: {
        code: `quote-race-${tag.toLowerCase()}`,
        name: `Quote Race Client ${tag}`,
        scopes: ["quotes:write", "quotes:read"],
      },
    });
    agreement = await prisma.integrationBillingAgreement.create({
      data: {
        clientId: client.id, reference: `quote-race-agreement-${tag}`,
        version: 1, status: "ACTIVE", billingModel: "PLATFORM_COLLECTED",
        currency: "NGN", effectiveFrom: new Date(now.getTime() - 60_000),
      },
    });
    partner = await prisma.transportPartner.create({
      data: {
        displayName: `Quote Race Partner ${tag}`,
        status: "ACTIVE",
        verificationStatus: "VERIFIED",
        verifiedAt: now,
      },
    });
    partnerAgreement = await prisma.partnerAgreement.create({
      data: {
        partnerId: partner.id,
        reference: `quote-race-partner-agreement-${tag}`,
        status: "ACTIVE",
        currency: "NGN",
        effectiveFrom: new Date(now.getTime() - 60_000),
        approvedAt: now,
      },
    });
    rateCard = await prisma.partnerRateCard.create({
      data: {
        agreementId: partnerAgreement.id,
        version: 1,
        status: "ACTIVE",
        currency: "NGN",
        effectiveFrom: new Date(now.getTime() - 60_000),
        publishedAt: now,
      },
    });
    await prisma.partnerRate.create({
      data: {
        rateCardId: rateCard.id,
        originServiceZoneId: originZone.id,
        destinationServiceZoneId: destinationZone.id,
        serviceType: "PARCEL_DELIVERY",
        parcelCategory: "electronics",
        minWeightGrams: 1,
        maxWeightGrams: 10000,
        transportChargeMinor: 2500n,
        estimatedTransitMinutes: 90,
        isActive: true,
      },
    });
    pricingRule = await prisma.pricingRule.create({
      data: {
        serviceZoneId: null,
        serviceType: "PARCEL_DELIVERY",
        currency: "NGN",
        fixedConnectionFeeMinor: 300n,
        isActive: true,
        effectiveFrom: new Date(now.getTime() - 60_000),
      },
    });

    const quote = await service.createQuote({
      client,
      idempotencyKey: `quote-create-${tag}`,
      input: {
        billingAgreementReference: agreement.reference,
        externalReference: `external-order-${tag}`,
        pickupServiceZoneId: originZone.id,
        destinationServiceZoneId: destinationZone.id,
        pickupAddress: "PostgreSQL race pickup",
        pickup: { latitude: 6.5, longitude: 3.3 },
        destinationAddress: "PostgreSQL race destination",
        destination: { latitude: 6.5, longitude: 3.8 },
        recipientName: "Race Test Recipient",
        recipientPhone: "+2348000000000",
        packages: [{
          externalPackageRef: `package-${tag}`,
          packageCategory: "electronics",
          weightGrams: 1000,
        }],
        expiresInMinutes: 60,
      },
    });
    assert.equal(quote.statusCode, 201);
    assert.equal(quote.body.quoteSession.status, "QUOTED");
    assert.equal(quote.body.options.length, 1);
    quoteSessionId = quote.body.quoteSession.id;
    const optionId = quote.body.options[0].id;

    const attempts = await Promise.allSettled([
      service.acceptOption({
        client, quoteSessionId, optionId, idempotencyKey: `quote-accept-a-${tag}`,
      }),
      service.acceptOption({
        client, quoteSessionId, optionId, idempotencyKey: `quote-accept-b-${tag}`,
      }),
    ]);

    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(attempts.filter(result => result.status === "rejected").length, 1);

    const [session, options, acceptanceRecords] = await Promise.all([
      prisma.integrationQuoteSession.findUnique({ where: { id: quoteSessionId } }),
      prisma.integrationQuoteOption.findMany({ where: { quoteSessionId } }),
      prisma.integrationIdempotencyRecord.findMany({
        where: {
          clientId: client.id,
          operation: `integration.quote.accept:${quoteSessionId}`,
        },
      }),
    ]);
    assert.equal(session.status, "SELECTED");
    assert.equal(session.selectedOptionId, optionId);
    assert.equal(options.filter(option => option.status === "SELECTED").length, 1);
    assert.equal(options.find(option => option.id === optionId)?.status, "SELECTED");
    assert.equal(acceptanceRecords.length, 1);
    assert.equal(acceptanceRecords[0].responseStatus, 200);
    assert.equal(acceptanceRecords[0].responseBody.status, "SELECTED");
  } finally {
    if (agreement) {
      const relatedSessions = await prisma.integrationQuoteSession.findMany({
        where: { billingAgreementId: agreement.id },
        select: { id: true },
      });
      const relatedSessionIds = relatedSessions.map(session => session.id);
      if (relatedSessionIds.length) {
        await prisma.integrationPaymentAttestation.deleteMany({
          where: { quoteSessionId: { in: relatedSessionIds } },
        });
        await prisma.integrationQuoteOption.deleteMany({
          where: { quoteSessionId: { in: relatedSessionIds } },
        });
        await prisma.integrationQuotePackage.deleteMany({
          where: { quoteSessionId: { in: relatedSessionIds } },
        });
        await prisma.integrationQuoteSession.deleteMany({
          where: { id: { in: relatedSessionIds } },
        });
      }
    }
    if (quoteSessionId && client) {
      await prisma.integrationIdempotencyRecord.deleteMany({
        where: { clientId: client.id, operation: `integration.quote.accept:${quoteSessionId}` },
      });
    }
    if (client) {
      await prisma.integrationExternalReference.deleteMany({ where: { clientId: client.id } });
      await prisma.integrationIdempotencyRecord.deleteMany({ where: { clientId: client.id } });
      await prisma.integrationBillingAgreement.deleteMany({ where: { clientId: client.id } });
      await prisma.integrationClient.deleteMany({ where: { id: client.id } });
    }
    if (pricingRule) await prisma.pricingRule.deleteMany({ where: { id: pricingRule.id } });
    if (rateCard) await prisma.partnerRate.deleteMany({ where: { rateCardId: rateCard.id } });
    if (rateCard) await prisma.partnerRateCard.deleteMany({ where: { id: rateCard.id } });
    if (partnerAgreement) await prisma.partnerAgreement.deleteMany({ where: { id: partnerAgreement.id } });
    if (partner) await prisma.transportPartner.deleteMany({ where: { id: partner.id } });
    const zoneIds = [originZone?.id, destinationZone?.id].filter(Boolean);
    if (zoneIds.length) {
      await prisma.serviceAvailability.deleteMany({ where: { serviceZoneId: { in: zoneIds } } });
      await prisma.serviceZone.deleteMany({ where: { id: { in: zoneIds } } });
    }
    const stateIds = [state?.id, destinationState?.id].filter(Boolean);
    if (stateIds.length) await prisma.state.deleteMany({ where: { id: { in: stateIds } } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("PostgreSQL earning assessments reject missing or mismatched source identities and invalid integer calculations", { skip: !enabled }, async () => {
  const tag = suffix();
  const base = {
    id: `earning-${tag}`,
    partnerId: "missing-partner",
    beneficiaryIdentityRevisionId: "missing-beneficiary",
    agreementRevisionId: "missing-agreement-revision",
    rateCardId: "missing-rate-card",
    rateId: "missing-rate",
    category: "RECEIVING",
    policyVersion: "HAT-10C3-C-V1",
    sourceEventAt: new Date(),
    sourceEvidenceReference: "test-evidence",
    parcelBookingId: "missing-booking",
    deliveryLegId: "missing-leg",
    hubPointId: "missing-hub",
    packageId: "missing-package",
    currency: "NGN",
    unitAmountMinor: 1000n,
    quantity: 1n,
    grossEntitlementMinor: 1000n,
    commissionBps: 500,
    commissionAmountMinor: 50n,
    roundingPolicyVersion: "HALF_UP_MINOR_UNIT_V1",
    sourceSnapshot: { source: "integrity-test" },
    beneficiarySnapshot: { legalName: "Test Beneficiary" },
    agreementSnapshot: { version: 1 },
    rateSnapshot: { version: 1 },
  };

  // The one-source constraint is evaluated before foreign-key resolution.
  await assert.rejects(prisma.partnerEarningAssessment.create({ data: base }));

  // With exactly one typed source, the exact integer commission constraint
  // must reject a value that is not 5% rounded half-up to the minor unit.
  await assert.rejects(prisma.partnerEarningAssessment.create({
    data: {
      ...base,
      id: `earning-invalid-commission-${tag}`,
      sourceReceivingAttributionId: "missing-source-attribution",
      commissionAmountMinor: 49n,
    },
  }));
});


test("PostgreSQL serializes concurrent partner and hub tariff rate-card versions", { skip: !enabled }, async () => {
  const tag = suffix();
  const now = new Date();
  const effectiveFrom = new Date(now.getTime() - 60_000);

  // CI supplies a fresh disposable PostgreSQL database for this suite.
  // The existing hub-service rate-card trigger rejects DELETE even for DRAFT
  // cards, so retain uniquely tagged fixtures instead of disabling the trigger
  // or weakening the immutable-card database guard during test cleanup.
  const partner = await prisma.transportPartner.create({
    data: { displayName: `Rate Card Concurrency Partner ${tag}` },
  });
  const agreement = await prisma.partnerAgreement.create({
    data: {
      partnerId: partner.id,
      reference: `RATE-CARD-CONCURRENCY-${tag}`,
      status: "DRAFT",
      currency: "NGN",
      effectiveFrom,
    },
  });
  const admin = await prisma.user.create({
    data: { fullName: `Rate Card Concurrency Admin ${tag}`, role: "ADMIN", status: "ACTIVE" },
  });

  const partnerPricing = createPartnerPricingAdminService({ prismaClient: prisma, clock: () => now });
  const hubTariffs = createHubServiceTariffsService({ prismaClient: prisma, clock: () => now });

  // Await every concurrent operation before asserting so a rejection cannot
  // leave another transaction running after this test has already failed.
  const outcomes = await Promise.allSettled([
    partnerPricing.createRateCard({
      agreementId: agreement.id,
      input: { currency: "NGN", effectiveFrom },
      actorUserId: admin.id,
    }),
    partnerPricing.createRateCard({
      agreementId: agreement.id,
      input: { currency: "NGN", effectiveFrom },
      actorUserId: admin.id,
    }),
    hubTariffs.createCard({
      agreementId: agreement.id,
      input: { effectiveFrom },
      actorUserId: admin.id,
    }),
    hubTariffs.createCard({
      agreementId: agreement.id,
      input: { effectiveFrom },
      actorUserId: admin.id,
    }),
  ]);
  const rejected = outcomes.find(outcome => outcome.status === "rejected");
  if (rejected) throw rejected.reason;
  const [partnerA, partnerB, hubA, hubB] = outcomes.map(outcome => outcome.value);

  assert.ok(partnerA.rateCard && partnerB.rateCard);
  assert.ok(hubA.rateCard && hubB.rateCard);
  assert.deepEqual(
    [partnerA.rateCard.version, partnerB.rateCard.version].sort((a, b) => a - b),
    [1, 2],
  );
  assert.deepEqual(
    [hubA.rateCard.version, hubB.rateCard.version].sort((a, b) => a - b),
    [1, 2],
  );

  const [persistedPartnerCards, persistedHubCards] = await Promise.all([
    prisma.partnerRateCard.findMany({
      where: { agreementId: agreement.id },
      orderBy: { version: "asc" },
      select: { version: true },
    }),
    prisma.partnerHubServiceRateCard.findMany({
      where: { agreementId: agreement.id },
      orderBy: { version: "asc" },
      select: { version: true },
    }),
  ]);
  assert.deepEqual(persistedPartnerCards.map(card => card.version), [1, 2]);
  assert.deepEqual(persistedHubCards.map(card => card.version), [1, 2]);
});


test("PostgreSQL serializes duplicate pickup and delivery verification on the assignment row", { skip: !enabled }, async () => {
  const repository = createAssignmentsRepository(prisma);

  for (const action of ["PICKUP", "DELIVERY"]) {
    const tag = suffix();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60_000);
    let country;
    let state;
    let zone;
    let passenger;
    let driverUser;
    let driverProfile;
    let ride;
    let assignment;
    let token;

    try {
      country = await prisma.country.create({
        data: { code: `T${tag}`, name: `Verification Race Country ${tag}` },
      });
      state = await prisma.state.create({
        data: { countryId: country.id, code: `S${tag}`, name: `Verification Race State ${tag}` },
      });
      zone = await prisma.serviceZone.create({
        data: { stateId: state.id, code: `Z${tag}`, name: `Verification Race Zone ${tag}` },
      });
      passenger = await prisma.user.create({
        data: { fullName: `Verification Race Passenger ${tag}`, status: "ACTIVE" },
      });
      driverUser = await prisma.user.create({
        data: { fullName: `Verification Race Driver ${tag}`, role: "DRIVER", status: "ACTIVE" },
      });
      driverProfile = await prisma.driverProfile.create({
        data: {
          userId: driverUser.id,
          verificationStatus: "VERIFIED",
          kycTier: "FULL",
          isOnline: true,
          isAvailable: true,
        },
      });
      ride = await prisma.rideBooking.create({
        data: {
          publicReference: `VERIFY-RACE-${action}-${tag}`,
          passengerId: passenger.id,
          pickupServiceZoneId: zone.id,
          destinationServiceZoneId: zone.id,
          status: action === "PICKUP" ? "PICKUP_VERIFICATION_PENDING" : "TRIP_COMPLETION_PENDING",
          paymentStatus: "SUCCEEDED",
          pickupAddress: "Verification race pickup",
          pickupLatitude: 6.5244,
          pickupLongitude: 3.3792,
          destinationAddress: "Verification race destination",
          destinationLatitude: 6.6018,
          destinationLongitude: 3.3515,
          vehicleType: "CAR",
          driverFareMinor: 1000n,
          connectionFeeMinor: 300n,
          customerPayableMinor: 1300n,
          pricingSnapshot: { source: "postgres-integrity-verification-race" },
        },
      });
      assignment = await prisma.driverAssignment.create({
        data: {
          rideBookingId: ride.id,
          driverProfileId: driverProfile.id,
          status: action === "PICKUP" ? "ARRIVED_AT_PICKUP" : "ARRIVED_AT_DESTINATION",
          agreedFareMinor: 1000n,
          currency: "NGN",
        },
      });
      token = await prisma.verificationToken.create({
        data: {
          rideBookingId: ride.id,
          action: action === "PICKUP" ? "RIDE_PICKUP" : "RIDE_COMPLETION",
          tokenHash: `verification-race-${action}-${tag}`,
          expiresAt,
        },
      });

      const verificationInput = {
        assignmentId: assignment.id,
        driverUserId: driverUser.id,
        action,
        tokenHash: token.tokenHash,
        now,
      };
      const outcomes = await Promise.all([
        repository.verifyCode(verificationInput),
        repository.verifyCode(verificationInput),
      ]);

      const expectedAssignmentStatus = action === "PICKUP" ? "PICKUP_CONFIRMED" : "COMPLETED";
      const expectedBookingStatus = action === "PICKUP" ? "TRIP_IN_PROGRESS" : "COMPLETED";
      const successful = outcomes.filter(result => result?.status === expectedAssignmentStatus && result?.conflict !== true);
      const conflicts = outcomes.filter(result => result?.conflict === true);
      assert.equal(successful.length, 1, `${action}: exactly one concurrent verification must complete`);
      assert.equal(conflicts.length, 1, `${action}: the competing verification must observe the completed transition`);

      const [persistedAssignment, persistedRide, persistedToken, events, payouts, persistedDriver] = await Promise.all([
        prisma.driverAssignment.findUnique({ where: { id: assignment.id } }),
        prisma.rideBooking.findUnique({ where: { id: ride.id } }),
        prisma.verificationToken.findUnique({ where: { id: token.id } }),
        prisma.bookingEvent.findMany({ where: { rideBookingId: ride.id } }),
        prisma.driverPayout.findMany({ where: { rideBookingId: ride.id } }),
        prisma.driverProfile.findUnique({ where: { id: driverProfile.id } }),
      ]);

      assert.equal(persistedAssignment.status, expectedAssignmentStatus);
      assert.equal(persistedRide.status, expectedBookingStatus);
      assert.equal(persistedToken.status, "CONSUMED");
      assert.equal(persistedToken.consumedByUserId, driverUser.id);
      assert.equal(events.filter(event => event.eventType === (action === "PICKUP" ? "PICKUP_VERIFIED" : "COMPLETION_VERIFIED")).length, 1);
      assert.equal(payouts.length, action === "DELIVERY" ? 1 : 0);
      assert.equal(persistedDriver.completedJobs, action === "DELIVERY" ? 1 : 0);
    } finally {
      if (ride) {
        await prisma.driverPayout.deleteMany({ where: { rideBookingId: ride.id } });
        await prisma.bookingEvent.deleteMany({ where: { rideBookingId: ride.id } });
        await prisma.verificationToken.deleteMany({ where: { rideBookingId: ride.id } });
        await prisma.driverAssignment.deleteMany({ where: { rideBookingId: ride.id } });
        await prisma.rideBooking.deleteMany({ where: { id: ride.id } });
      }
      if (driverProfile) await prisma.driverProfile.deleteMany({ where: { id: driverProfile.id } });
      const userIds = [passenger?.id, driverUser?.id].filter(Boolean);
      if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
      if (state) await prisma.state.deleteMany({ where: { id: state.id } });
      if (country) await prisma.country.deleteMany({ where: { id: country.id } });
    }
  }
});


test("PostgreSQL keeps a cancelled parcel cancelled when payment succeeds late and opens refund review", { skip: !enabled }, async () => {
  const tag = suffix();
  const reference = `LATE-CANCEL-PAY-${tag}`;
  let country;
  let state;
  let zone;
  let sender;
  let booking;
  let attempt;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Late Payment Country ${tag}` } });
    state = await prisma.state.create({ data: { countryId: country.id, code: `S${tag}`, name: `Late Payment State ${tag}` } });
    zone = await prisma.serviceZone.create({ data: { stateId: state.id, code: `Z${tag}`, name: `Late Payment Zone ${tag}` } });
    sender = await prisma.user.create({ data: { fullName: `Late Payment Sender ${tag}`, status: "ACTIVE" } });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `LATE-CANCEL-BOOKING-${tag}`,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        status: "CANCELLED",
        paymentStatus: "INITIALIZED",
        pickupAddress: "Late payment pickup",
        pickupLatitude: 6.5244,
        pickupLongitude: 3.3792,
        destinationAddress: "Late payment destination",
        destinationLatitude: 6.6018,
        destinationLongitude: 3.3515,
        recipientName: "Late Payment Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        connectionFeeMinor: 300n,
        pricingSnapshot: { source: "late-payment-cancellation-integrity-test" },
      },
    });
    attempt = await prisma.paymentAttempt.create({
      data: {
        parcelBookingId: booking.id,
        provider: "PAYSTACK",
        providerReference: reference,
        idempotencyKey: `LATE-CANCEL-KEY-${tag}`,
        status: "INITIALIZED",
        amountMinor: 4300n,
        currency: "NGN",
      },
    });

    const repository = createPaymentsRepository(prisma);
    const result = await repository.settle({
      reference,
      amountMinor: 4300n,
      currency: "NGN",
      providerPayload: { event: "charge.success", reference },
      providerEventId: `late-cancel-event-${tag}`,
      eventType: "charge.success",
      payloadHash: `late-cancel-hash-${tag}`,
    });

    assert.equal(result.status, "settled_after_cancellation");
    assert.equal(result.bookingId, booking.id);
    assert.ok(result.refundRequestReference);
    assert.ok(result.supportTicketReference);

    const [persistedBooking, persistedAttempt, refund, ticket, events, activeAssignments] = await Promise.all([
      prisma.parcelBooking.findUnique({ where: { id: booking.id } }),
      prisma.paymentAttempt.findUnique({ where: { id: attempt.id } }),
      prisma.refundRequest.findUnique({ where: { idempotencyKey: `late-payment-cancellation-${attempt.id}` } }),
      prisma.supportTicket.findUnique({ where: { publicReference: result.supportTicketReference } }),
      prisma.bookingEvent.findMany({ where: { parcelBookingId: booking.id } }),
      prisma.driverAssignment.count({ where: { parcelBookingId: booking.id, status: { in: ["AWAITING_PAYMENT", "ACCEPTED", "ARRIVED_AT_PICKUP", "PICKUP_CONFIRMED", "IN_PROGRESS", "ARRIVED_AT_DESTINATION"] } } }),
    ]);

    assert.equal(persistedBooking.status, "CANCELLED");
    assert.equal(persistedBooking.paymentStatus, "SUCCEEDED");
    assert.equal(persistedAttempt.status, "SUCCEEDED");
    assert.equal(refund.status, "PENDING_REVIEW");
    assert.equal(refund.amountMinor, 4300n);
    assert.equal(refund.requestedByUserId, sender.id);
    assert.equal(ticket.status, "OPEN");
    assert.equal(ticket.priority, "HIGH");
    assert.equal(events.filter(event => event.eventType === "PAYMENT_CAPTURED_AFTER_CANCELLATION").length, 1);
    assert.equal(activeAssignments, 0);
  } finally {
    if (booking) {
      await prisma.supportTicket.deleteMany({ where: { bookingId: booking.id } });
      await prisma.refundRequest.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.bookingEvent.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.paymentAttempt.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    }
    if (sender) await prisma.user.deleteMany({ where: { id: sender.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("PostgreSQL does not reopen a completed booking when a late payment success has an unexpected state", { skip: !enabled }, async () => {
  const tag = suffix();
  const reference = `UNEXPECTED-STATE-PAY-${tag}`;
  let country;
  let state;
  let zone;
  let sender;
  let booking;
  let attempt;
  let providerEventId;

  try {
    country = await prisma.country.create({ data: { code: `T${tag}`, name: `Unexpected Payment Country ${tag}` } });
    state = await prisma.state.create({ data: { countryId: country.id, code: `S${tag}`, name: `Unexpected Payment State ${tag}` } });
    zone = await prisma.serviceZone.create({ data: { stateId: state.id, code: `Z${tag}`, name: `Unexpected Payment Zone ${tag}` } });
    sender = await prisma.user.create({ data: { fullName: `Unexpected Payment Sender ${tag}`, status: "ACTIVE" } });
    booking = await prisma.parcelBooking.create({
      data: {
        publicReference: `UNEXPECTED-STATE-BOOKING-${tag}`,
        senderId: sender.id,
        pickupServiceZoneId: zone.id,
        destinationServiceZoneId: zone.id,
        status: "COMPLETED",
        paymentStatus: "INITIALIZED",
        pickupAddress: "Unexpected payment pickup",
        pickupLatitude: 6.5244,
        pickupLongitude: 3.3792,
        destinationAddress: "Unexpected payment destination",
        destinationLatitude: 6.6018,
        destinationLongitude: 3.3515,
        recipientName: "Unexpected Payment Recipient",
        recipientPhone: "+2348000000000",
        parcelCategory: "DOCUMENT",
        parcelSize: "SMALL",
        connectionFeeMinor: 300n,
        pricingSnapshot: { source: "unexpected-payment-state-integrity-test" },
      },
    });
    attempt = await prisma.paymentAttempt.create({
      data: {
        parcelBookingId: booking.id,
        provider: "PAYSTACK",
        providerReference: reference,
        idempotencyKey: `UNEXPECTED-STATE-KEY-${tag}`,
        status: "INITIALIZED",
        amountMinor: 4300n,
        currency: "NGN",
      },
    });
    providerEventId = `unexpected-state-event-${tag}`;

    const result = await createPaymentsRepository(prisma).settle({
      reference,
      amountMinor: 4300n,
      currency: "NGN",
      providerPayload: { event: "charge.success", reference },
      providerEventId,
      eventType: "charge.success",
      payloadHash: `unexpected-state-hash-${tag}`,
    });

    assert.equal(result.status, "reconciliation_required");
    assert.equal(result.reason, "BOOKING_STATE_NOT_SETTLEABLE");
    const [persistedBooking, persistedAttempt, event, audit] = await Promise.all([
      prisma.parcelBooking.findUnique({ where: { id: booking.id } }),
      prisma.paymentAttempt.findUnique({ where: { id: attempt.id } }),
      prisma.providerWebhookEvent.findUnique({ where: { provider_providerEventId: { provider: "PAYSTACK", providerEventId } } }),
      prisma.operationalAuditEvent.findFirst({ where: { entityType: "PAYMENT_ATTEMPT", entityId: attempt.id, action: "PAYMENT_SUCCESS_WITH_UNEXPECTED_BOOKING_STATE_REQUIRES_RECONCILIATION" } }),
    ]);

    assert.equal(persistedBooking.status, "COMPLETED");
    assert.equal(persistedBooking.paymentStatus, "INITIALIZED");
    assert.equal(persistedAttempt.status, "INITIALIZED");
    assert.ok(event.processedAt);
    assert.match(event.processingError, /not an eligible payment-settlement state/);
    assert.ok(audit);
  } finally {
    if (booking) {
      if (attempt) await prisma.operationalAuditEvent.deleteMany({ where: { entityType: "PAYMENT_ATTEMPT", entityId: attempt.id } });
      if (providerEventId) await prisma.providerWebhookEvent.deleteMany({ where: { provider: "PAYSTACK", providerEventId } });
      await prisma.paymentAttempt.deleteMany({ where: { parcelBookingId: booking.id } });
      await prisma.parcelBooking.deleteMany({ where: { id: booking.id } });
    }
    if (sender) await prisma.user.deleteMany({ where: { id: sender.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});


test("PostgreSQL records administrator resolution of a provider webhook exception", { skip: !enabled }, async () => {
  const tag = suffix();
  const providerEventId = `resolved-webhook-${tag}`;
  let admin;
  let event;

  try {
    admin = await prisma.user.create({
      data: { fullName: `Webhook Resolver ${tag}`, role: "ADMIN", status: "ACTIVE" },
    });
    event = await prisma.providerWebhookEvent.create({
      data: {
        provider: "PAYSTACK",
        providerEventId,
        eventType: "charge.success",
        payloadHash: `resolved-hash-${tag}`,
        processedAt: new Date(),
        processingError: "Provider success arrived while the booking was completed.",
      },
    });

    const repository = createFinanceRepository(prisma);
    const result = await repository.resolveProviderWebhookException({
      id: event.id,
      actorUserId: admin.id,
      resolutionNote: "Matched the provider event against the settlement ledger and approved refund review.",
    });

    assert.equal(result.resolvedByUserId, admin.id);
    assert.ok(result.resolvedAt instanceof Date);
    assert.match(result.resolutionNote, /Matched the provider event/);
    const audit = await prisma.operationalAuditEvent.findFirst({
      where: { entityType: "PROVIDER_WEBHOOK_EVENT", entityId: event.id, action: "PROVIDER_WEBHOOK_EXCEPTION_RESOLVED" },
    });
    assert.ok(audit);
    assert.equal(audit.actorUserId, admin.id);

    const report = await repository.reconciliation();
    assert.equal(report.providerWebhookExceptions.some(item => item.id === event.id), false);
  } finally {
    if (event) await prisma.operationalAuditEvent.deleteMany({ where: { entityType: "PROVIDER_WEBHOOK_EVENT", entityId: event.id } });
    if (event) await prisma.providerWebhookEvent.deleteMany({ where: { id: event.id } });
    if (admin) await prisma.user.deleteMany({ where: { id: admin.id } });
  }
});
