import test from "node:test";
import assert from "node:assert/strict";
import { createCustodyService } from "../src/modules/custody/custody.service.js";

const now = new Date("2026-10-30T12:00:00.000Z");
const booking = { id: "booking-1", senderId: "sender-1", paymentStatus: "SUCCEEDED", status: "IN_TRANSIT", recipientName: "Recipient", recipientPhone: "08000000000", senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-1" };
const leg = {
  id: "leg-1", parcelBookingId: "booking-1", status: "IN_TRANSIT",
  originHubPointId: "hub-1", destinationHubPointId: "hub-2",
  parcelBooking: booking,
  assignments: [{ driverProfileId: "driver-1", driverProfile: { id: "driver-1", userId: "driver-user-1" } }],
  partnerAssignments: [],
};
function tx(overrides = {}) {
  const calls = { audits: [], cases: [], handovers: [] };
  const base = {
    user: { findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now }), updateMany: async () => ({ count: 1 }) },
    deliveryLeg: { findUnique: async () => leg, findFirst: async () => null, updateMany: async () => ({ count: 1 }) },
    driverProfile: { findUnique: async () => ({ id: "driver-1", userId: "driver-user-1", verificationStatus: "VERIFIED" }), findMany: async () => [], update: async () => ({}) },
    hubPoint: { findUnique: async () => ({ id: "hub-1", status: "ACTIVE" }) },
    hubPointOperator: { findUnique: async () => null, findMany: async () => [], findFirst: async () => null, upsert: async ({ create }) => ({ id: "hub-operator-1", ...create }), update: async () => ({}), count: async () => 0 },
    transportPartner: { findUnique: async () => null },
    transportPartnerMember: { findUnique: async () => null, findMany: async () => [] },
    hubIntakeRecord: { findFirst: async () => ({ id: "hub-intake-1" }), count: async () => 0, aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }), create: async ({ data }) => ({ id: "hub-intake-1", ...data }), update: async ({ where, data }) => ({ id: where.id, ...data }) },
    custodyHandover: {
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }) => { const value = { id: "handover-1", status: "PENDING_CONFIRMATION", ...data }; calls.handovers.push(value); return value; },
      update: async ({ where, data }) => ({ id: where.id, status: data.status, ...data }),
    },
    operationalCase: { create: async ({ data }) => { const value = { id: "case-1", ...data }; calls.cases.push(value); return value; } },
    bookingEvent: { create: async ({ data }) => ({ id: "booking-event-custody", createdAt: now, ...data }) },
    integrationShipmentEvent: { findUnique: async () => null },
    parcelBookingPackage: { findMany: async () => [] },
    hubIntakePackageAttribution: { createManyAndReturn: async ({ data }) => data.map((item, index) => ({ id: `intake-attribution-${index + 1}`, ...item })), findMany: async () => [] },
    partnerAgreementRevision: { findMany: async () => [] },
    partnerHubServiceRateCard: { findMany: async () => [] },
    partnerEarningAssessment: { createMany: async () => ({ count: 0 }) },
    hubCustodyPackageEvent: { createMany: async ({ data }) => ({ count: data.length }), findMany: async () => [] },
    parcelBooking: { findUnique: async () => ({ id: "booking-1", integrationClientId: null, senderId: "sender-1" }), update: async () => ({}) },
    driverAssignment: { findFirst: async () => null, updateMany: async () => ({ count: 1 }) },
    driverPayout: { upsert: async () => ({ id: "driver-payout-1" }) },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
    $queryRaw: async () => [],
    $transaction: async callback => callback(base),
  };
  Object.assign(base, overrides);
  return { db: base, calls };
}

test("sender can initiate a pending handover to an assigned driver", async () => {
  const { db, calls } = tx();
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "DRIVER", toPartyId: "driver-1",
    conditionAtRelease: "Sealed, no visible damage",
  }, "sender-1");
  assert.equal(result.handover.status, "PENDING_CONFIRMATION");
  assert.equal(result.handover.initiatedByUserId, "sender-1");
  assert.equal(calls.audits[0].action, "CUSTODY_HANDOVER_INITIATED");
});

test("hub cannot release a cancellation-pending parcel to a driver or partner", async () => {
  const cancellationLeg = {
    ...leg,
    parcelBooking: { ...booking, status: "CANCELLATION_PENDING" },
  };
  const { db } = tx({
    deliveryLeg: { findUnique: async () => cancellationLeg },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  const result = await service.createHandover({
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed",
  }, "hub-operator-user");

  assert.equal(result.blocker, "BOOKING_CANCELLATION_PENDING");
});

test("local driver hub arrival during cancellation review preserves booking hold and defers payout", async () => {
  const cancellationBooking = { ...booking, status: "CANCELLATION_PENDING" };
  const cancellationLeg = {
    ...leg,
    type: "INTERSTATE_TRANSPORT",
    status: "DELIVERY_VERIFICATION_PENDING",
    destinationHubPointId: "hub-2",
    originHubPointId: "hub-1",
    parcelBooking: cancellationBooking,
    assignments: [{ driverProfileId: "driver-1", status: "ARRIVED_AT_DESTINATION" }],
  };
  const handover = {
    id: "handover-cancelled-driver",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "driver-user-1",
    fromPartyType: "DRIVER",
    fromPartyId: "driver-1",
    toPartyType: "HUB",
    toPartyId: "hub-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: cancellationBooking,
    deliveryLeg: cancellationLeg,
  };
  const assignmentUpdates = [];
  const bookingUpdates = [];
  const payoutCreates = [];
  const driverProfileUpdates = [];
  const { db, calls } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "new-handover", ...data }),
    },
    deliveryLeg: { findUnique: async () => cancellationLeg, updateMany: async () => ({ count: 1 }) },
    parcelBooking: { findUnique: async () => ({ id: "booking-1", status: "CANCELLATION_PENDING", integrationClientId: null }), update: async ({ data }) => { bookingUpdates.push(data); return data; } },
    hubPointOperator: {
      findUnique: async () => ({ isActive: true, role: "OPERATOR" }),
      findMany: async () => [],
      findFirst: async () => null,
      upsert: async ({ create }) => ({ id: "hub-operator-1", ...create }),
      update: async () => ({}),
      count: async () => 0,
    },
    hubIntakeRecord: {
      findFirst: async () => null,
      count: async () => 0,
      aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }),
      create: async ({ data }) => ({ id: "hub-intake-cancel", ...data }),
      update: async ({ where, data }) => ({ id: where.id, ...data }),
    },
    driverAssignment: {
      findFirst: async () => ({ id: "driver-assignment-1", driverProfileId: "driver-1", status: "ARRIVED_AT_DESTINATION", agreedFareMinor: 2500n, currency: "NGN", payoutReviewRequired: false }),
      updateMany: async ({ data }) => { assignmentUpdates.push(data); return { count: 1 }; },
    },
    driverProfile: { update: async ({ data }) => { driverProfileUpdates.push(data); return data; } },
    driverPayout: { upsert: async ({ create }) => { payoutCreates.push(create); return create; } },
    operationalCase: {
      findFirst: async () => null,
      create: async ({ data }) => { calls.cases.push(data); return { id: "cancel-hub-case", ...data }; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: handover.id,
    userId: "hub-operator-user",
    weightGrams: 100,
    conditionAtReceipt: "Parcel sealed",
  });

  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(assignmentUpdates[0].status, "COMPLETED");
  assert.equal(assignmentUpdates[0].payoutReviewRequired, true);
  assert.equal(payoutCreates.length, 0);
  assert.deepEqual(driverProfileUpdates[0], { isAvailable: true });
  assert.equal(bookingUpdates.length, 0);
  assert.equal(calls.cases.length, 1);
  assert.equal(calls.cases[0].hubPointId, "hub-1");
  assert.equal(calls.audits.some(item => item.action === "CANCELLATION_PARCEL_RECEIVED_AT_HUB"), true);
});

test("sender cannot transfer a cancellation-pending parcel into new driver custody", async () => {
  const cancellationLeg = {
    ...leg,
    parcelBooking: { ...booking, status: "CANCELLATION_PENDING" },
  };
  const { db } = tx({
    deliveryLeg: { findUnique: async () => cancellationLeg },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  const result = await service.createHandover({
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    fromPartyType: "SENDER",
    fromPartyId: "sender-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1");

  assert.equal(result.blocker, "BOOKING_CANCELLATION_PENDING");
});

test("pending hub release cannot be confirmed after cancellation review begins", async () => {
  const pendingHandover = {
    id: "handover-hub-release-cancel",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "hub-operator-1",
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: { ...booking, status: "IN_TRANSIT" },
  };
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => pendingHandover,
      update: async ({ where, data }) => ({ id: where.id, ...pendingHandover, ...data }),
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "new-handover", ...data }),
    },
    parcelBooking: {
      findUnique: async () => ({ id: "booking-1", status: "CANCELLATION_PENDING" }),
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: pendingHandover.id,
    userId: "driver-user-1",
    conditionAtReceipt: "Parcel sealed",
  });

  assert.equal(result.blocker, "BOOKING_CANCELLATION_PENDING");
});

test("partner safe-stop at an intermediate hub during cancellation defers contracted payable", async () => {
  const cancellationBooking = { ...booking, status: "CANCELLATION_PENDING" };
  const cancellationLeg = {
    ...leg,
    type: "INTERSTATE_TRANSPORT",
    status: "IN_TRANSIT",
    originHubPointId: "hub-1",
    destinationHubPointId: "hub-2",
    parcelBooking: cancellationBooking,
    partnerAssignments: [{ partnerId: "partner-1", status: "IN_TRANSIT" }],
  };
  const handover = {
    id: "handover-partner-safe-stop",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "partner-operator-1",
    fromPartyType: "TRANSPORT_PARTNER",
    fromPartyId: "partner-1",
    toPartyType: "HUB",
    toPartyId: "hub-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: cancellationBooking,
    deliveryLeg: cancellationLeg,
  };
  const assignmentUpdates = [];
  const payableCreates = [];
  const bookingUpdates = [];
  const { db, calls } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "new-handover", ...data }),
    },
    deliveryLeg: { findUnique: async () => cancellationLeg, updateMany: async () => ({ count: 1 }) },
    parcelBooking: {
      findUnique: async () => ({ id: "booking-1", status: "CANCELLATION_PENDING", integrationClientId: null }),
      update: async ({ data }) => { bookingUpdates.push(data); return data; },
    },
    hubPointOperator: {
      findUnique: async () => ({ isActive: true, role: "OPERATOR" }),
      findMany: async () => [],
      findFirst: async () => null,
      upsert: async ({ create }) => ({ id: "hub-operator-1", ...create }),
      update: async () => ({}),
      count: async () => 0,
    },
    hubIntakeRecord: {
      findFirst: async () => null,
      count: async () => 0,
      aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }),
      create: async ({ data }) => ({ id: "partner-hub-intake", ...data }),
      update: async ({ where, data }) => ({ id: where.id, ...data }),
    },
    partnerDeliveryAssignment: {
      findFirst: async () => ({ id: "partner-assignment-1", partnerId: "partner-1", agreementId: "agreement-1", deliveryLegId: "leg-1", status: "IN_TRANSIT", agreedTransportChargeMinor: 10000n, currency: "NGN" }),
      updateMany: async ({ data }) => { assignmentUpdates.push(data); return { count: 1 }; },
    },
    partnerPayable: { upsert: async ({ create }) => { payableCreates.push(create); return { id: "partner-payable-1", ...create }; } },
    operationalCase: {
      findFirst: async () => null,
      create: async ({ data }) => { calls.cases.push(data); return { id: "partner-safe-stop-case", ...data }; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: handover.id,
    userId: "hub-operator-user",
    weightGrams: 100,
    conditionAtReceipt: "Parcel sealed",
  });

  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(assignmentUpdates[0].status, "COMPLETED");
  assert.equal(payableCreates.length, 0);
  assert.equal(bookingUpdates.length, 0);
  assert.equal(calls.cases.length, 1);
  assert.match(calls.cases[0].description, /safe-stop handover/i);
  const custodyEvent = calls.audits.find(item => item.action === "PARTNER_EXECUTION_SAFE_STOP_PENDING_COMPENSATION_REVIEW");
  assert.ok(custodyEvent);
});

test("sender cannot hand a parcel to a hub unless it is the booking's selected origin hub", async () => {
  const { db } = tx({
    deliveryLeg: { findUnique: async () => ({
      ...leg,
      parcelBooking: { ...booking, senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null },
    }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-1",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1");
  assert.equal(result.blocker, "SENDER_HUB_DROPOFF_ROUTE_MISMATCH");
});

test("sender cannot deposit a parcel at a destination hub instead of the selected origin hub", async () => {
  const { db } = tx({
    deliveryLeg: { findUnique: async () => ({
      ...leg,
      parcelBooking: { ...booking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-2" },
    }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-2",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1");
  assert.equal(result.blocker, "SENDER_HUB_DROPOFF_ROUTE_MISMATCH");
});

test("sender can initiate hub intake only at the exact selected origin hub", async () => {
  const { db, calls } = tx({
    deliveryLeg: { findUnique: async () => ({
      ...leg,
      parcelBooking: { ...booking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-1" },
    }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-1",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1");
  assert.equal(result.handover.status, "PENDING_CONFIRMATION");
  assert.equal(result.handover.toPartyType, "HUB");
  assert.equal(calls.audits[0].action, "CUSTODY_HANDOVER_INITIATED");
});

test("hub confirmation rechecks sender handoff selection before creating intake", async () => {
  const pendingHandover = {
    id: "handover-sender-hub",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1",
    fromPartyType: "SENDER",
    fromPartyId: "sender-1",
    toPartyType: "HUB",
    toPartyId: "hub-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: { ...booking, senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null },
    deliveryLeg: { ...leg, originHubPointId: "hub-1" },
  };
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => pendingHandover,
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "new-handover", ...data }),
      update: async ({ where, data }) => ({ id: where.id, ...pendingHandover, ...data }),
    },
    hubPointOperator: {
      findUnique: async () => ({ isActive: true, role: "OPERATOR" }),
      findMany: async () => [],
      findFirst: async () => null,
      upsert: async ({ create }) => ({ id: "hub-operator-1", ...create }),
      update: async () => ({}),
      count: async () => 0,
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.confirmHandover({
    handoverId: pendingHandover.id,
    userId: "hub-operator-user",
    weightGrams: 100,
    conditionAtReceipt: "Parcel sealed",
  }), error => error.code === "SENDER_HUB_DROPOFF_ROUTE_MISMATCH");
});

test("unassigned driver cannot be used as a custody party", async () => {
  const { db } = tx({ driverProfile: { findUnique: async () => ({ id: "driver-2", userId: "driver-user-2" }) } });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "DRIVER", toPartyId: "driver-2",
    conditionAtRelease: "Sealed",
  }, "sender-1"), error => error.code === "INVALID_CUSTODY_PARTY");
});

test("receiving driver rejection creates an operational case transactionally", async () => {
  const handover = {
    id: "handover-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "DRIVER", toPartyId: "driver-1", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"), parcelBooking: booking,
  };
  const { db, calls } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "new-handover", ...data }),
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: "handover-1", userId: "driver-user-1",
    conditionAtReceipt: "Outer packaging torn",
    rejectReason: "Parcel condition differs from release record.",
  });
  assert.equal(result.handover.status, "REJECTED");
  assert.equal(result.operationalCase.type, "FAILED_HANDOVER");
  assert.equal(result.operationalCase.priority, "HIGH");
  assert.equal(calls.cases.length, 1);
  assert.equal(calls.audits[0].action, "CUSTODY_HANDOVER_REJECTED");
});

test("a user who is not the receiving driver cannot confirm a handover", async () => {
  const handover = {
    id: "handover-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", toPartyType: "DRIVER", toPartyId: "driver-1",
    status: "PENDING_CONFIRMATION", expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: booking,
  };
  const { db } = tx({
    custodyHandover: { findUnique: async () => handover, update: async () => ({}), findFirst: async () => null, create: async () => ({}) },
    driverProfile: { findUnique: async () => ({ id: "driver-1", userId: "someone-else", verificationStatus: "VERIFIED" }), findMany: async () => [] },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.confirmHandover({ handoverId: "handover-1", userId: "intruder-1" }), error => error.statusCode === 403);
});

test("confirmed hub release closes every accepted package custody interval", async () => {
  const handover = {
    id: "handover-hub-release", parcelBookingId: "booking-1", deliveryLegId: "leg-2",
    initiatedByUserId: "hub-operator-1", fromPartyType: "HUB", fromPartyId: "hub-1",
    toPartyType: "DRIVER", toPartyId: "driver-1", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"), parcelBooking: booking,
  };
  const intake = {
    id: "intake-active-1",
    packageAttributions: [{
      id: "intake-attribution-1", parcelBookingId: "booking-1", hubPointId: "hub-1",
      partnerId: "partner-1", packageId: "package-1", decision: "ACCEPTED",
    }],
    driverAssignmentHubRecovery: null,
    disposition: null,
  };
  const opening = {
    id: "custody-open-1", eventType: "OPENED", intakeAttributionId: "intake-attribution-1",
    parcelBookingId: "booking-1", deliveryLegId: "leg-1", hubPointId: "hub-1",
    partnerId: "partner-1", packageId: "package-1", eventAt: new Date("2026-10-30T11:00:00.000Z"),
  };
  const calls = { custodyEvents: [], intakeUpdates: [], audits: [] };
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    hubIntakeRecord: {
      findFirst: async () => intake,
      update: async ({ where, data }) => { calls.intakeUpdates.push(data); return { id: where.id, ...data }; },
    },
    hubCustodyPackageEvent: {
      findMany: async () => [opening],
      createMany: async ({ data }) => { calls.custodyEvents.push(...data); return { count: data.length }; },
    },
    deliveryLeg: { findUnique: async ({ where }) => ({ ...leg, id: where.id, originHubPointId: "hub-1" }) },
    operationalCase: { findFirst: async () => null },
    driverProfile: {
      findUnique: async () => ({ id: "driver-1", userId: "driver-user-1", verificationStatus: "VERIFIED" }),
      update: async () => ({}),
    },
    driverAssignment: {
      findFirst: async () => ({ id: "assignment-1", status: "ARRIVED_AT_PICKUP" }),
      updateMany: async () => ({ count: 1 }),
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({ handoverId: handover.id, userId: "driver-user-1" });
  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(calls.custodyEvents.length, 1);
  assert.equal(calls.custodyEvents[0].eventType, "CLOSED");
  assert.equal(calls.custodyEvents[0].openingEventId, opening.id);
  assert.equal(calls.custodyEvents[0].packageId, "package-1");
  assert.equal(calls.custodyEvents[0].handoverId, handover.id);
  assert.equal(calls.custodyEvents[0].eventAt.getTime(), now.getTime());
  assert.equal(calls.custodyEvents[0].deliveryLegId, "leg-2");
  assert.equal(calls.intakeUpdates[0].status, "RELEASED");
});

test("releasing user cannot confirm their own handover", async () => {
  const handover = {
    id: "handover-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", toPartyType: "DRIVER", toPartyId: "driver-1",
    status: "PENDING_CONFIRMATION", expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: booking,
  };
  const { db } = tx({ custodyHandover: { findUnique: async () => handover } });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.confirmHandover({ handoverId: "handover-1", userId: "sender-1" }), error => error.code === "HANDOVER_SELF_CONFIRMATION");
});

test("admin can add an existing partner operator as a hub operator without downgrading their role", async () => {
  const { db } = tx({
    user: { findUnique: async () => ({ id: "operator-1", status: "ACTIVE", role: "PARTNER_OPERATOR", emailVerifiedAt: now }) },
    hubPoint: { findUnique: async () => ({ id: "hub-1", status: "ACTIVE" }) },
    hubPointOperator: {
      findUnique: async () => null,
      count: async () => 1,
      upsert: async ({ create }) => ({ id: "hub-operator-1", ...create }),
    },
  });
  let roleUpdates = 0;
  db.user.update = async () => { roleUpdates += 1; };
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.addHubOperator({ hubPointId: "hub-1", userId: "operator-1", actorUserId: "admin-1" });
  assert.equal(result.operator.isActive, true);
  assert.equal(roleUpdates, 0);
});


test("verified booking recipient can be the receiving custody party", async () => {
  const { db, calls } = tx({
    user: {
      findUnique: async ({ where }) => where.id === "recipient-1"
        ? { id: "recipient-1", status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08000000000", phoneVerifiedAt: now }
        : { id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "RECIPIENT", toPartyId: "recipient-1",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1");
  assert.equal(result.handover.toPartyType, "RECIPIENT");
  assert.equal(calls.audits[0].action, "CUSTODY_HANDOVER_INITIATED");
});

test("recipient account with a mismatched phone cannot be a custody party", async () => {
  const { db } = tx({
    user: {
      findUnique: async ({ where }) => where.id === "recipient-1"
        ? { id: "recipient-1", status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08011111111", phoneVerifiedAt: now }
        : { id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.createHandover({
    parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "RECIPIENT", toPartyId: "recipient-1",
    conditionAtRelease: "Parcel sealed",
  }, "sender-1"), error => error.code === "RECIPIENT_VERIFICATION_REQUIRED");
});

test("hub intake records immutable accepted and rejected package attribution", async () => {
  const handover = {
    id: "handover-package-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-2", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: { ...booking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-2" },
    deliveryLeg: { ...leg, originHubPointId: "hub-2" },
    conditionAtRelease: "Sealed",
  };
  const calls = { attributions: [], audits: [], custodyEvents: [] };
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    hubPoint: { findUnique: async () => ({
      id: "hub-2", partnerId: "partner-1", status: "ACTIVE", serviceZoneId: "zone-2",
      acceptedParcelTypes: [], capacityConfig: {},
    }) },
    hubPointOperator: { findUnique: async () => ({ hubPointId: "hub-2", userId: "hub-user-1", isActive: true }) },
    hubIntakeRecord: {
      findFirst: async () => null,
      count: async () => 0,
      aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }),
      create: async ({ data }) => ({ id: "intake-package-1", ...data }),
    },
    parcelBookingPackage: {
      findMany: async () => [
        { id: "package-1", parcelBookingId: "booking-1", packageSequence: 1 },
        { id: "package-2", parcelBookingId: "booking-1", packageSequence: 2 },
      ],
    },
    hubIntakePackageAttribution: {
      findMany: async () => [],
      createManyAndReturn: async ({ data }) => {
        const rows = data.map((item, index) => ({ id: `intake-attribution-${index + 1}`, ...item }));
        calls.attributions.push(...rows);
        return rows;
      },
    },
    hubCustodyPackageEvent: {
      createMany: async ({ data }) => { calls.custodyEvents.push(...data); return { count: data.length }; },
      findMany: async () => [],
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: handover.id,
    userId: "hub-user-1",
    conditionAtReceipt: "Outer packaging intact",
    weightGrams: 900,
    packageDecisions: [
      { packageId: "package-1", decision: "ACCEPTED" },
      { packageId: "package-2", decision: "REJECTED", rejectionReason: "Visible damage" },
    ],
  });
  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(result.intake.id, "intake-package-1");
  assert.equal(calls.attributions.length, 2);
  assert.deepEqual(calls.attributions.map(item => item.decision), ["ACCEPTED", "REJECTED"]);
  assert.ok(calls.attributions.every(item => item.recordedByUserId === "hub-user-1"));
  assert.ok(calls.attributions.every(item => item.hubPointId === "hub-2" && item.partnerId === "partner-1"));
  assert.ok(calls.attributions.every(item => item.recordedAt.getTime() === now.getTime()));
  assert.equal(calls.audits[0].action, "HUB_INTAKE_PACKAGE_ATTRIBUTIONS_RECORDED");
  assert.deepEqual(calls.audits[0].after.acceptedPackageIds, ["package-1"]);
  assert.deepEqual(calls.audits[0].after.rejectedPackageIds, ["package-2"]);
  assert.equal(calls.custodyEvents.length, 1);
  assert.equal(calls.custodyEvents[0].eventType, "OPENED");
  assert.equal(calls.custodyEvents[0].packageId, "package-1");
  assert.equal(calls.custodyEvents[0].handoverId, handover.id);
  assert.equal(calls.custodyEvents[0].eventAt.getTime(), now.getTime());
});

test("hub intake refuses package-bearing bookings without explicit package decisions", async () => {
  const handover = {
    id: "handover-package-required", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-2", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"), parcelBooking: { ...booking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-2" },
    deliveryLeg: { ...leg, originHubPointId: "hub-2" },
  };
  const { db } = tx({
    custodyHandover: { findUnique: async () => handover },
    hubPoint: { findUnique: async () => ({ id: "hub-2", status: "ACTIVE", serviceZoneId: "zone-2", acceptedParcelTypes: [], capacityConfig: {} }) },
    hubPointOperator: { findUnique: async () => ({ isActive: true }) },
    hubIntakeRecord: { findFirst: async () => null, count: async () => 0, aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }), create: async () => { throw new Error("must not create intake"); } },
    parcelBookingPackage: { findMany: async () => [{ id: "package-1", parcelBookingId: "booking-1", packageSequence: 1 }] },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.confirmHandover({
    handoverId: handover.id, userId: "hub-user-1", weightGrams: 400,
  }), error => error.code === "HUB_INTAKE_PACKAGE_ATTRIBUTION_REQUIRED");
});

test("hub intake rejects package attribution that does not exactly match the booking", async () => {
  const handover = {
    id: "handover-package-mismatch", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "sender-1", fromPartyType: "SENDER", fromPartyId: "sender-1",
    toPartyType: "HUB", toPartyId: "hub-2", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"), parcelBooking: { ...booking, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-2" },
    deliveryLeg: { ...leg, originHubPointId: "hub-2" },
  };
  const { db } = tx({
    custodyHandover: { findUnique: async () => handover },
    hubPoint: { findUnique: async () => ({ id: "hub-2", status: "ACTIVE", serviceZoneId: "zone-2", acceptedParcelTypes: [], capacityConfig: {} }) },
    hubPointOperator: { findUnique: async () => ({ isActive: true }) },
    hubIntakeRecord: { findFirst: async () => null, count: async () => 0, aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }), create: async () => { throw new Error("must not create intake"); } },
    parcelBookingPackage: { findMany: async () => [{ id: "package-1", parcelBookingId: "booking-1", packageSequence: 1 }] },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.confirmHandover({
    handoverId: handover.id, userId: "hub-user-1", weightGrams: 400,
    packageDecisions: [{ packageId: "package-from-another-booking", decision: "ACCEPTED" }],
  }), error => error.code === "HUB_INTAKE_PACKAGE_SET_MISMATCH");
});

test("confirmed destination hub handover completes partner assignment and creates one payable", async () => {
  const handover = {
    id: "handover-partner-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    initiatedByUserId: "partner-user-1", fromPartyType: "TRANSPORT_PARTNER", fromPartyId: "partner-1",
    toPartyType: "HUB", toPartyId: "hub-2", status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"), parcelBooking: booking,
  };
  const calls = { assignmentUpdates: [], legUpdates: [], payables: [], audits: [] };
  const partnerLeg = { ...leg, destinationHubPointId: "hub-2", metadata: { pricingSource: "PLATFORM_OPERATIONAL_TARIFF", requiresOperationalReview: true }, partnerAssignments: [{ partnerId: "partner-1", status: "IN_TRANSIT" }] };
  const { db } = tx({
    user: { findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "HUB_OPERATOR", emailVerifiedAt: now, phone: null, phoneVerifiedAt: null }) },
    custodyHandover: { findUnique: async () => handover, update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }) },
    deliveryLeg: {
      findUnique: async () => partnerLeg,
      updateMany: async ({ where, data }) => { calls.legUpdates.push({ where, data }); return { count: 1 }; },
      findFirst: async () => ({ id: "next-hat-leg", status: "PLANNED", metadata: { pricingSource: "PLATFORM_OPERATIONAL_TARIFF", requiresOperationalReview: true } }),
    },
    hubPoint: { findUnique: async () => ({ id: "hub-2", status: "ACTIVE" }) },
    hubPointOperator: { findUnique: async () => ({ hubPointId: "hub-2", userId: "hub-user-1", isActive: true }) },
    hubIntakeRecord: { findFirst: async () => null, count: async () => 0, aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }), create: async ({ data }) => ({ id: "intake-partner-1", ...data }) },
    transportPartner: { findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" }) },
    transportPartnerMember: { findUnique: async () => ({ partnerId: "partner-1", userId: "partner-user-1", isActive: true }) },
    partnerDeliveryAssignment: {
      findFirst: async () => ({ id: "partner-assignment-1", partnerId: "partner-1", agreementId: "agreement-1", deliveryLegId: "leg-1", status: "IN_TRANSIT", agreedTransportChargeMinor: 450000n, currency: "NGN" }),
      updateMany: async ({ where, data }) => { calls.assignmentUpdates.push({ where, data }); return { count: 1 }; },
    },
    partnerPayable: {
      upsert: async ({ where, create }) => { calls.payables.push({ where, create }); return { id: "payable-1", amountMinor: create.amountMinor, currency: create.currency }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: handover.id, userId: "hub-user-1", conditionAtReceipt: "Sealed and intact", weightGrams: 450,
  });
  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(calls.assignmentUpdates[0].data.status, "COMPLETED");
  assert.equal(calls.legUpdates[0].data.status, "COMPLETED");
  assert.equal(calls.legUpdates.length, 1, "the next HAT leg must remain PLANNED until ER-03 and ER-04");
  assert.equal(calls.payables[0].create.sourceChargeMinor, 450000n);
  assert.equal(calls.payables[0].create.amountMinor, 450000n);
  assert.equal(calls.audits.some(item => item.action === "PARTNER_EXECUTION_COMPLETED_AND_PAYABLE_CREATED"), true);
});



test("partner-to-recipient custody is rejected for non-integration bookings", async () => {
  const ordinaryPartnerLeg = {
    ...leg,
    type: "INTERSTATE_TRANSPORT",
    destinationHubPointId: null,
    parcelBooking: booking,
    partnerAssignments: [{ partnerId: "partner-1", status: "IN_TRANSIT" }],
  };
  const handover = {
    id: "handover-ordinary-recipient",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "partner-user-1",
    fromPartyType: "TRANSPORT_PARTNER",
    fromPartyId: "partner-1",
    toPartyType: "RECIPIENT",
    toPartyId: "recipient-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: booking,
  };
  const { db } = tx({
    user: {
      findUnique: async ({ where }) => where.id === "recipient-1"
        ? { id: "recipient-1", status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08000000000", phoneVerifiedAt: now }
        : { id: where.id, status: "ACTIVE", role: "PARTNER_OPERATOR", emailVerifiedAt: now },
    },
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    deliveryLeg: { findUnique: async () => ordinaryPartnerLeg },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(
    service.confirmHandover({ handoverId: handover.id, userId: "recipient-1" }),
    error => error.code === "PARTNER_RECIPIENT_HANDOVER_NOT_SUPPORTED",
  );
});

test("integration recipient handover is rejected when a later delivery leg exists", async () => {
  const integrationBooking = { ...booking, senderId: null, integrationClientId: "market-iq-client-1" };
  const handover = {
    id: "handover-partner-recipient-later-leg",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "partner-user-1",
    fromPartyType: "TRANSPORT_PARTNER",
    fromPartyId: "partner-1",
    toPartyType: "RECIPIENT",
    toPartyId: "recipient-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: integrationBooking,
  };
  const partnerLeg = {
    ...leg,
    type: "INTERSTATE_TRANSPORT",
    destinationHubPointId: null,
    parcelBooking: integrationBooking,
    partnerAssignments: [{ partnerId: "partner-1", status: "IN_TRANSIT" }],
  };
  const { db } = tx({
    user: {
      findUnique: async ({ where }) => where.id === "recipient-1"
        ? { id: "recipient-1", status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08000000000", phoneVerifiedAt: now }
        : { id: where.id, status: "ACTIVE", role: "PARTNER_OPERATOR", emailVerifiedAt: now },
    },
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    deliveryLeg: {
      findUnique: async () => partnerLeg,
      findFirst: async () => ({ id: "leg-2", status: "PLANNED" }),
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(
    service.confirmHandover({ handoverId: handover.id, userId: "recipient-1" }),
    error => error.code === "RECIPIENT_HANDOVER_NOT_TERMINAL",
  );
});

test("confirmed partner-to-recipient handover completes an integration end-to-end shipment", async () => {
  const integrationBooking = { ...booking, senderId: null, integrationClientId: "market-iq-client-1" };
  const handover = {
    id: "handover-partner-recipient-1",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "partner-user-1",
    fromPartyType: "TRANSPORT_PARTNER",
    fromPartyId: "partner-1",
    toPartyType: "RECIPIENT",
    toPartyId: "recipient-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: integrationBooking,
  };
  const calls = { assignmentUpdates: [], legUpdates: [], payables: [], bookingUpdates: [], bookingEvents: [], integrationEvents: [], audits: [] };
  const partnerLeg = {
    ...leg,
    type: "INTERSTATE_TRANSPORT",
    destinationHubPointId: null,
    parcelBooking: integrationBooking,
    partnerAssignments: [{ partnerId: "partner-1", status: "IN_TRANSIT" }],
  };
  const { db } = tx({
    user: {
      findUnique: async ({ where }) => where.id === "recipient-1"
        ? { id: "recipient-1", status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08000000000", phoneVerifiedAt: now }
        : { id: where.id, status: "ACTIVE", role: "PARTNER_OPERATOR", emailVerifiedAt: now },
    },
    custodyHandover: {
      findUnique: async () => handover,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    deliveryLeg: {
      findUnique: async () => partnerLeg,
      findFirst: async () => null,
      updateMany: async ({ where, data }) => { calls.legUpdates.push({ where, data }); return { count: 1 }; },
    },
    transportPartner: { findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" }) },
    transportPartnerMember: { findUnique: async () => ({ partnerId: "partner-1", userId: "partner-user-1", isActive: true }) },
    partnerDeliveryAssignment: {
      findFirst: async () => ({
        id: "partner-assignment-1", partnerId: "partner-1", agreementId: "agreement-1",
        deliveryLegId: "leg-1", status: "IN_TRANSIT",
        agreedTransportChargeMinor: 450000n, currency: "NGN",
      }),
      updateMany: async ({ where, data }) => { calls.assignmentUpdates.push({ where, data }); return { count: 1 }; },
    },
    partnerPayable: {
      upsert: async ({ where, create }) => {
        calls.payables.push({ where, create });
        return { id: "payable-1", amountMinor: create.amountMinor, currency: create.currency };
      },
    },
    parcelBooking: {
      findUnique: async () => ({ id: "booking-1", integrationClientId: "market-iq-client-1", senderId: null, publicReference: "LH-123", status: "IN_TRANSIT" }),
      update: async ({ where, data }) => { calls.bookingUpdates.push({ where, data }); return { id: where.id, ...data }; },
    },
    bookingEvent: {
      create: async ({ data }) => {
        const event = { id: "booking-event-recipient", createdAt: now, ...data };
        calls.bookingEvents.push(event);
        return event;
      },
    },
    integrationShipmentEvent: {
      findUnique: async () => null,
      create: async ({ data }) => { calls.integrationEvents.push(data); return { id: "integration-event-1", sequence: data.sequence, eventType: data.eventType }; },
    },
    integrationWebhookEndpoint: { findMany: async () => [] },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.confirmHandover({
    handoverId: handover.id,
    userId: "recipient-1",
    conditionAtReceipt: "Parcel received sealed and intact",
  });
  assert.equal(result.handover.status, "CONFIRMED");
  assert.equal(calls.assignmentUpdates[0].data.status, "COMPLETED");
  assert.equal(calls.legUpdates[0].data.status, "COMPLETED");
  assert.equal(calls.bookingUpdates[0].data.status, "COMPLETED");
  assert.equal(calls.payables.length, 1);
  assert.equal(calls.bookingEvents[0].eventType, "PARTNER_RECIPIENT_CUSTODY_CONFIRMED");
  assert.equal(calls.integrationEvents[0].eventType, "shipment.delivery_leg_completed");
  assert.equal(calls.audits.some(item => item.action === "PARTNER_EXECUTION_COMPLETED_AND_PAYABLE_CREATED"), true);
});

test("admin can record an off-platform verified recipient phone with an audit trail", async () => {
  const calls = { audits: [], updates: [] };
  const { db } = tx({
    user: {
      findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: "08000000000", phoneVerifiedAt: null }),
      update: async ({ where, data }) => { calls.updates.push({ where, data }); return { id: where.id, ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setRecipientPhoneVerification({
    userId: "recipient-1", verified: true, verificationMethod: "CALLBACK",
    reason: "Recipient number confirmed by an outbound verification call.",
    actorUserId: "admin-1",
  });
  assert.equal(result.user.phoneVerifiedAt, now);
  assert.equal(calls.updates[0].data.phoneVerifiedAt, now);
  assert.equal(calls.audits[0].action, "USER_PHONE_VERIFIED_BY_ADMIN");
});

test("admin cannot verify a user without a phone number", async () => {
  const { db } = tx({
    user: { findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now, phone: null, phoneVerifiedAt: null }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setRecipientPhoneVerification({
    userId: "recipient-1", verified: true, verificationMethod: "CALLBACK",
    reason: "Attempted phone verification.",
    actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "USER_PHONE_REQUIRED");
});


test("hub operational reads deny users without an active hub membership", async () => {
  const { db } = tx();
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  await assert.rejects(service.listHubIntakes({ userId: "unaffiliated-user" }), error => error.statusCode === 403);
  await assert.rejects(service.listHubHandovers({ userId: "unaffiliated-user" }), error => error.statusCode === 403);
  await assert.rejects(service.listHubDispatchable({ userId: "unaffiliated-user" }), error => error.statusCode === 403);
});

test("hub operational reads deny explicit hub IDs outside the caller's memberships", async () => {
  const { db } = tx({
    hubPointOperator: {
      findMany: async () => [{ hubPointId: "hub-1", isActive: true, canDispatch: true }],
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  await assert.rejects(
    service.listHubIntakes({ userId: "hub-operator-1", hubPointId: "hub-2" }),
    error => error.statusCode === 403,
  );
  await assert.rejects(
    service.listHubHandovers({ userId: "hub-operator-1", hubPointId: "hub-2" }),
    error => error.statusCode === 403,
  );
  await assert.rejects(
    service.listHubDispatchable({ userId: "hub-operator-1", hubPointId: "hub-2" }),
    error => error.statusCode === 403,
  );
});

test("hub operational reads scope repository queries to only the caller's active memberships", async () => {
  const queries = {};
  const { db } = tx({
    hubPointOperator: {
      findMany: async () => [{ hubPointId: "hub-1", isActive: true, canDispatch: true }],
    },
    hubIntakeRecord: {
      findMany: async args => { queries.intakes = args; return []; },
    },
    custodyHandover: {
      findMany: async args => { queries.handovers = args; return []; },
    },
    deliveryLeg: {
      findMany: async args => { queries.dispatchable = args; return []; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  await service.listHubIntakes({ userId: "hub-operator-1" });
  await service.listHubHandovers({ userId: "hub-operator-1" });
  await service.listHubDispatchable({ userId: "hub-operator-1" });

  assert.deepEqual(queries.intakes.where.hubPointId, { in: ["hub-1"] });
  assert.deepEqual(queries.handovers.where, {
    toPartyType: "HUB",
    toPartyId: { in: ["hub-1"] },
  });
  assert.deepEqual(queries.dispatchable.where.originHubPointId, { in: ["hub-1"] });
});

test("hub handover initiation denies a user who is not an active member of the releasing hub", async () => {
  let deliveryLegReads = 0;
  const { db } = tx({
    hubPointOperator: { findUnique: async () => null },
    deliveryLeg: {
      findUnique: async () => { deliveryLegReads += 1; return leg; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  await assert.rejects(
    service.createHubHandover({
      hubPointId: "hub-1",
      deliveryLegId: "leg-1",
      toPartyType: "DRIVER",
      toPartyId: "driver-1",
      conditionAtRelease: "Parcel sealed",
    }, "unaffiliated-user"),
    error => error.statusCode === 403,
  );
  assert.equal(deliveryLegReads, 0);
});

test("hub exception reporting denies a user who is not an active member of the reporting hub", async () => {
  let legLocks = 0;
  const { db } = tx({
    hubPointOperator: { findUnique: async () => null },
    $queryRaw: async () => { legLocks += 1; return []; },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });

  await assert.rejects(
    service.reportHubException({
      hubPointId: "hub-1",
      deliveryLegId: "leg-1",
      type: "DAMAGED_PARCEL",
      title: "Damaged parcel",
      description: "Parcel packaging is visibly damaged.",
    }, "unaffiliated-user"),
    error => error.statusCode === 403,
  );
  assert.equal(legLocks, 0);
});


test("adding a hub membership preserves the user's global account role", async () => {
  const { db, calls } = tx({
    user: {
      findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now }),
    },
    hubPoint: { findUnique: async () => ({ id: "hub-1", status: "PENDING" }) },
    hubPointOperator: {
      findUnique: async () => null,
      upsert: async ({ create }) => ({ id: "hub-operator-customer", ...create }),
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.addHubOperator({
    hubPointId: "hub-1", userId: "customer-1", role: "MANAGER", actorUserId: "admin-1",
  });
  assert.equal(result.operator.userId, "customer-1");
  assert.equal(result.operator.role, "MANAGER");
  assert.equal(calls.audits[0].before, null);
  assert.deepEqual(calls.audits[0].after, {
    hubPointId: "hub-1", userId: "customer-1", role: "MANAGER", isActive: true,
  });
});


test("deactivating a hub membership does not demote the user's global account role", async () => {
  const { db, calls } = tx({
    user: {
      findUnique: async ({ where }) => ({ id: where.id, status: "ACTIVE", role: "CUSTOMER", emailVerifiedAt: now }),
      updateMany: async () => { throw new Error("Membership must not mutate the global user role."); },
    },
    hubPoint: { findUnique: async () => ({ id: "hub-1", status: "SUSPENDED" }) },
    hubPointOperator: {
      findFirst: async () => ({ id: "operator-1", hubPointId: "hub-1", userId: "customer-1", role: "OPERATOR", isActive: true }),
      update: async ({ where, data }) => ({ id: where.id, hubPointId: "hub-1", userId: "customer-1", role: "OPERATOR", ...data }),
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setHubOperatorStatus({
    hubPointId: "hub-1", operatorId: "operator-1", isActive: false, actorUserId: "admin-1",
  });
  assert.equal(result.operator.isActive, false);
  assert.equal(calls.audits[0].before.isActive, true);
  assert.equal(calls.audits[0].after.isActive, false);
});


const hubRecoveryAssignment = {
  id: "assignment-safety-1",
  parcelBookingId: "booking-1",
  deliveryLegId: "leg-1",
  status: "IN_PROGRESS",
  pickupAt: now,
  executionHoldAt: now,
  executionHoldReason: "Reported safety incident",
  executionHoldActorUserId: "admin-1",
  executionHoldOperationalCaseId: "case-safety-1",
  parcelBooking: { ...booking, parcelCategory: "DOCUMENT", publicReference: "LH-RECOVERY-1" },
  deliveryLeg: {
    id: "leg-1", parcelBookingId: "booking-1", status: "IN_TRANSIT", type: "DIRECT",
    originServiceZoneId: "zone-1", destinationServiceZoneId: "zone-2",
  },
};
const hubSafetyCase = {
  id: "case-safety-1", type: "SAFETY_INCIDENT", status: "IN_PROGRESS",
  parcelBookingId: "booking-1", deliveryLegId: "leg-1",
};
const hubRecoveryConfig = {
  id: "hub-recovery-1", status: "ACTIVE", serviceZoneId: "zone-2",
  acceptedParcelTypes: ["DOCUMENT"],
  capacityConfig: { maxParcels: 5, maxWeightGrams: 50000 },
};

test("admin authorizes hub custody recovery only for a paid, held parcel assignment already in custody", async () => {
  const calls = { recoveries: [], audits: [], assignmentUpdates: [] };
  const { db } = tx({
    driverAssignment: {
      findUnique: async () => hubRecoveryAssignment,
      updateMany: async args => { calls.assignmentUpdates.push(args); return { count: 1 }; },
    },
    driverAssignmentRecovery: { findFirst: async () => null },
    driverAssignmentHubRecovery: {
      findFirst: async () => null,
      create: async ({ data }) => { const recovery = { id: "hub-recovery-1", ...data }; calls.recoveries.push(recovery); return recovery; },
    },
    hubIntakeRecord: { findFirst: async () => null },
    operationalCase: { findUnique: async () => hubSafetyCase },
    hubPoint: { findUnique: async () => hubRecoveryConfig },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.initiateAdminHubRecovery({
    assignmentId: "assignment-safety-1",
    hubPointId: "hub-recovery-1",
    reason: "Move parcel to a secure hub pending safety investigation.",
    actorUserId: "admin-1",
  });
  assert.equal(result.recovery.status, "PENDING_RECEIPT");
  assert.equal(result.recovery.operationalCaseId, "case-safety-1");
  assert.equal(calls.recoveries.length, 1);
  assert.equal(calls.assignmentUpdates.length, 0);
  assert.equal(calls.audits[0].action, "DRIVER_ASSIGNMENT_HUB_RECOVERY_AUTHORIZED");
});

test("admin cannot authorize hub recovery for a pre-pickup assignment", async () => {
  const { db } = tx({
    driverAssignment: { findUnique: async () => ({ ...hubRecoveryAssignment, pickupAt: null }) },
    operationalCase: { findUnique: async () => hubSafetyCase },
    driverAssignmentRecovery: { findFirst: async () => null },
    driverAssignmentHubRecovery: { findFirst: async () => null },
    hubIntakeRecord: { findFirst: async () => null },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.initiateAdminHubRecovery({
    assignmentId: "assignment-safety-1", hubPointId: "hub-recovery-1",
    reason: "Secure parcel pending investigation.", actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "ASSIGNMENT_NOT_IN_CUSTODY");
});

test("admin cannot select a hub outside both service zones of the source leg", async () => {
  const { db } = tx({
    driverAssignment: { findUnique: async () => hubRecoveryAssignment },
    operationalCase: { findUnique: async () => hubSafetyCase },
    driverAssignmentRecovery: { findFirst: async () => null },
    driverAssignmentHubRecovery: { findFirst: async () => null },
    hubIntakeRecord: { findFirst: async () => null },
    hubPoint: { findUnique: async () => ({ ...hubRecoveryConfig, serviceZoneId: "zone-elsewhere" }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.initiateAdminHubRecovery({
    assignmentId: "assignment-safety-1", hubPointId: "hub-recovery-1",
    reason: "Secure parcel pending investigation.", actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "HUB_OUTSIDE_LEG_SERVICE_ZONES");
});

test("hub operator receipt creates intake and retires the held assignment without completing its leg", async () => {
  const recovery = {
    id: "hub-recovery-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    sourceAssignmentId: "assignment-safety-1", hubPointId: "hub-recovery-1",
    operationalCaseId: "case-safety-1", status: "PENDING_RECEIPT",
    reason: "Move parcel to a secure hub pending safety investigation.",
    hubIntakeRecord: null,
  };
  const calls = { intakes: [], assignmentUpdates: [], recoveryUpdates: [], audits: [], legUpdates: [], bookingUpdates: [] };
  const { db } = tx({
    driverAssignment: {
      findUnique: async () => hubRecoveryAssignment,
      updateMany: async args => { calls.assignmentUpdates.push(args); return { count: 1 }; },
    },
    driverAssignmentHubRecovery: {
      findUnique: async () => recovery,
      update: async ({ where, data }) => { calls.recoveryUpdates.push({ where, data }); return { ...recovery, ...data }; },
    },
    operationalCase: { findUnique: async () => hubSafetyCase },
    hubPointOperator: { findUnique: async () => ({ hubPointId: "hub-recovery-1", userId: "hub-operator-1", isActive: true }) },
    hubPoint: { findUnique: async () => hubRecoveryConfig },
    hubIntakeRecord: {
      findFirst: async () => null,
      count: async () => 0,
      aggregate: async () => ({ _sum: { weightGrams: 0, volumeCm3: 0 } }),
      create: async ({ data }) => { const intake = { id: "intake-recovery-1", ...data }; calls.intakes.push(intake); return intake; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
    deliveryLeg: {
      findUnique: async () => leg,
      findFirst: async () => null,
      updateMany: async args => { calls.legUpdates.push(args); return { count: 1 }; },
    },
    parcelBooking: { findUnique: async () => booking, update: async args => { calls.bookingUpdates.push(args); return {}; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.receiveAdminHubRecovery({
    recoveryId: "hub-recovery-1",
    userId: "hub-operator-1",
    conditionAtReceipt: "Parcel sealed; no visible damage.",
    weightGrams: 850,
  });
  assert.equal(result.recovery.status, "CONFIRMED");
  assert.equal(result.intake.status, "RECEIVED");
  assert.equal(calls.assignmentUpdates[0].data.status, "FAILED");
  assert.equal(calls.assignmentUpdates[0].data.payoutReviewRequired, true);
  assert.equal(calls.assignmentUpdates[0].data.executionHoldAt, null);
  assert.equal(calls.recoveryUpdates[0].data.hubIntakeRecordId, "intake-recovery-1");
  assert.equal(calls.legUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.audits.some(item => item.action === "DRIVER_ASSIGNMENT_HUB_RECOVERY_RECEIVED"), true);
});

test("hub recovery receipt rejects partial dimensions before creating intake", async () => {
  const recovery = {
    id: "hub-recovery-1", parcelBookingId: "booking-1", deliveryLegId: "leg-1",
    sourceAssignmentId: "assignment-safety-1", hubPointId: "hub-recovery-1",
    operationalCaseId: "case-safety-1", status: "PENDING_RECEIPT",
    reason: "Move parcel to a secure hub pending safety investigation.",
  };
  let intakeCreates = 0;
  const { db } = tx({
    driverAssignment: { findUnique: async () => hubRecoveryAssignment },
    driverAssignmentHubRecovery: { findUnique: async () => recovery },
    operationalCase: { findUnique: async () => hubSafetyCase },
    hubPointOperator: { findUnique: async () => ({ isActive: true }) },
    hubPoint: { findUnique: async () => hubRecoveryConfig },
    hubIntakeRecord: { findFirst: async () => null, create: async () => { intakeCreates += 1; return {}; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(service.receiveAdminHubRecovery({
    recoveryId: "hub-recovery-1", userId: "hub-operator-1",
    conditionAtReceipt: "Parcel sealed.", weightGrams: 850, lengthMm: 100,
  }), error => error.code === "HUB_INTAKE_DIMENSIONS_INCOMPLETE");
  assert.equal(intakeCreates, 0);
});

test("cancelling pending hub recovery does not release the source assignment safety hold", async () => {
  const recovery = {
    id: "hub-recovery-1", status: "PENDING_RECEIPT", hubIntakeRecordId: null,
    sourceAssignment: { id: "assignment-safety-1", executionHoldAt: now },
  };
  const calls = { updates: [], audits: [] };
  const { db } = tx({
    driverAssignmentHubRecovery: {
      findUnique: async () => recovery,
      update: async ({ where, data }) => { calls.updates.push({ where, data }); return { ...recovery, ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.cancelAdminHubRecovery({
    recoveryId: "hub-recovery-1", actorUserId: "admin-1",
    reason: "Selected hub cannot safely store this parcel.",
  });
  assert.equal(result.recovery.status, "CANCELLED");
  assert.equal(calls.updates.length, 1);
  assert.equal(calls.audits[0].action, "DRIVER_ASSIGNMENT_HUB_RECOVERY_CANCELLED");
});


test("confirmed hub recovery replay remains restricted to an active member of that hub", async () => {
  const { db } = tx({
    driverAssignmentHubRecovery: {
      findUnique: async () => ({
        id: "hub-recovery-1", hubPointId: "hub-recovery-1", status: "CONFIRMED",
        hubIntakeRecord: { id: "intake-recovery-1" },
      }),
    },
    hubPointOperator: { findUnique: async () => null },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(
    service.receiveAdminHubRecovery({
      recoveryId: "hub-recovery-1", userId: "unaffiliated-user",
      conditionAtReceipt: "Parcel sealed.", weightGrams: 850,
    }),
    error => error.statusCode === 403,
  );
});


function recoveredIntakeContext(overrides = {}) {
  return {
    id: "intake-recovery-1",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    hubPointId: "hub-recovery-1",
    status: "RECEIVED",
    parcelBooking: {
      id: "booking-1", status: "IN_TRANSIT", paymentStatus: "SUCCEEDED",
      parcelCategory: "PARCEL", destinationServiceZoneId: "zone-destination",
      destinationLatitude: 6.5, destinationLongitude: 3.4,
      pricingSnapshot: { quoteId: "quote-1" },
    },
    deliveryLeg: {
      id: "leg-1", sequence: 1, status: "IN_TRANSIT", type: "INTERSTATE_TRANSPORT",
      metadata: { quoteId: "quote-1" },
    },
    hubPoint: {
      id: "hub-recovery-1", name: "Recovery Hub", status: "ACTIVE",
      serviceZoneId: "zone-origin", latitude: 6.4, longitude: 3.3, acceptedParcelTypes: [],
    },
    driverAssignmentHubRecovery: { id: "hub-recovery-record-1", status: "CONFIRMED", operationalCaseId: "case-safety-1" },
    disposition: null,
    ...overrides,
  };
}

function hubDispositionDb({ intake = recoveredIntakeContext(), destinationStateId = "state-1", destinationHub = null } = {}) {
  const calls = { audits: [], legCreates: [], legUpdates: [], dispositionCreates: [], dispositionUpdates: [], bookingUpdates: [] };
  const { db } = tx({
    hubIntakeRecord: {
      findUnique: async () => intake,
      findFirst: async () => ({ id: intake.id }),
      update: async ({ where, data }) => ({ id: where.id, ...data }),
    },
    deliveryLeg: {
      findUnique: async () => leg,
      findFirst: async () => ({ id: "leg-1", sequence: 1 }),
      updateMany: async args => { calls.legUpdates.push(args); return { count: 1 }; },
      create: async ({ data }) => { const result = { id: "leg-2", ...data }; calls.legCreates.push(result); return result; },
    },
    hubPoint: {
      findUnique: async ({ where }) => where.id === "hub-recovery-1"
        ? intake.hubPoint
        : destinationHub,
    },
    serviceZone: {
      findUnique: async ({ where }) => ({
        id: where.id, isActive: true,
        state: { id: where.id === "zone-origin" ? "state-1" : destinationStateId, isActive: true, country: { isActive: true } },
      }),
    },
    custodyHandover: { findFirst: async () => null },
    operationalCase: { findFirst: async () => null },
    hubIntakeDisposition: {
      findUnique: async () => intake.disposition,
      create: async ({ data }) => {
        const result = { id: "disposition-1", ...data };
        calls.dispositionCreates.push(result);
        return result;
      },
      update: async ({ where, data }) => {
        const result = { id: where.id, ...intake.disposition, ...data };
        calls.dispositionUpdates.push(result);
        return result;
      },
    },
    parcelBooking: {
      findUnique: async () => booking,
      update: async args => { calls.bookingUpdates.push(args); return {}; },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  });
  return { db, calls };
}

test("Admin can hold a recovered hub intake without creating or activating a delivery leg", async () => {
  const { db, calls } = hubDispositionDb();
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setAdminHubIntakeDisposition({
    intakeRecordId: "intake-recovery-1",
    decision: "HOLD_FOR_INVESTIGATION",
    reason: "Parcel condition requires a documented investigation.",
    actorUserId: "admin-1",
  });
  assert.equal(result.disposition.status, "HELD");
  assert.equal(calls.legCreates.length, 0);
  assert.equal(calls.legUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.audits[0].action, "HUB_RECOVERED_PARCEL_HELD_FOR_INVESTIGATION");
});

test("Admin continuation creates a same-state final-mile leg and fails the superseded leg", async () => {
  const { db, calls } = hubDispositionDb();
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setAdminHubIntakeDisposition({
    intakeRecordId: "intake-recovery-1",
    decision: "CONTINUE_DELIVERY",
    reason: "Safety review permits controlled continuation to the recipient.",
    destinationServiceZoneId: "zone-destination",
    actorUserId: "admin-1",
  });
  assert.equal(result.disposition.status, "ROUTE_APPROVED");
  assert.equal(result.nextDeliveryLeg.type, "FINAL_MILE");
  assert.equal(result.nextDeliveryLeg.status, "PLANNED");
  assert.equal(result.nextDeliveryLeg.originHubPointId, "hub-recovery-1");
  assert.equal(result.nextDeliveryLeg.metadata.sourceQuoteId, "quote-1");
  assert.equal(calls.legUpdates[0].data.status, "FAILED");
  assert.equal(calls.legUpdates[0].data.failureReason, "HUB_CUSTODY_RECOVERY_ROUTE_REPLANNED");
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.audits[0].action, "HUB_RECOVERED_PARCEL_ROUTE_APPROVED");
});

test("cross-state recovery continuation requires an explicitly selected destination hub", async () => {
  const { db, calls } = hubDispositionDb({ destinationStateId: "state-2" });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setAdminHubIntakeDisposition({
    intakeRecordId: "intake-recovery-1",
    decision: "CONTINUE_DELIVERY",
    reason: "Continue through a verified receiving hub in the destination state.",
    destinationServiceZoneId: "zone-destination",
    actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "CONTINUATION_DESTINATION_HUB_REQUIRED");
  assert.equal(calls.legCreates.length, 0);
  assert.equal(calls.legUpdates.length, 0);
});

test("cross-state hub continuation creates an interstate partner leg", async () => {
  const destinationHub = {
    id: "hub-destination", name: "Destination Hub", status: "ACTIVE",
    serviceZoneId: "zone-destination", latitude: 7.1, longitude: 4.2,
    acceptedParcelTypes: ["PARCEL"],
  };
  const { db, calls } = hubDispositionDb({ destinationStateId: "state-2", destinationHub });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.setAdminHubIntakeDisposition({
    intakeRecordId: "intake-recovery-1",
    decision: "CONTINUE_DELIVERY",
    reason: "Continue via the approved destination hub.",
    destinationServiceZoneId: "zone-destination",
    destinationHubPointId: "hub-destination",
    actorUserId: "admin-1",
  });
  assert.equal(result.nextDeliveryLeg.type, "INTERSTATE_TRANSPORT");
  assert.equal(result.nextDeliveryLeg.destinationHubPointId, "hub-destination");
  assert.equal(calls.legCreates.length, 1);
});

test("recovered hub intake cannot be released on a leg other than its approved continuation", async () => {
  const { db } = tx({
    hubPointOperator: { findUnique: async () => ({ isActive: true, role: "OPERATOR" }) },
    hubIntakeRecord: { findFirst: async () => ({
      id: "intake-recovery-1",
      driverAssignmentHubRecovery: { id: "hub-recovery-record-1" },
      disposition: { id: "disposition-1", status: "ROUTE_APPROVED", nextDeliveryLegId: "different-leg" },
    }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHubHandover({
    hubPointId: "hub-1",
    deliveryLegId: "leg-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed and ready for onward movement.",
  }, "hub-operator-1");
  assert.equal(result.blocker, "HUB_RECOVERY_DISPOSITION_REQUIRED");
});


test("generic custody confirmation cannot release a recovery intake on an unapproved continuation leg", async () => {
  const handover = {
    id: "handover-recovery-1",
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    initiatedByUserId: "hub-operator-1",
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: booking,
  };
  let intakeUpdates = 0;
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      findFirst: async () => null,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    driverProfile: {
      findUnique: async () => ({ id: "driver-1", userId: "driver-user-1", verificationStatus: "VERIFIED" }),
    },
    operationalCase: { findFirst: async () => null },
    hubIntakeRecord: {
      findFirst: async () => ({
        id: "intake-recovery-1",
        driverAssignmentHubRecovery: { id: "hub-recovery-record-1" },
        disposition: { id: "disposition-1", status: "ROUTE_APPROVED", nextDeliveryLegId: "different-leg" },
      }),
      update: async () => { intakeUpdates += 1; return {}; },
    },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(
    service.confirmHandover({ handoverId: "handover-recovery-1", userId: "driver-user-1" }),
    error => error.code === "HUB_RECOVERY_DISPOSITION_REQUIRED",
  );
  assert.equal(intakeUpdates, 0);
});


test("generic hub handover initiation cannot bypass a recovery disposition", async () => {
  const { db } = tx({
    hubPointOperator: { findUnique: async () => ({ isActive: true, role: "OPERATOR" }) },
    deliveryLeg: {
      findUnique: async () => ({
        ...leg,
        assignments: [{ driverProfileId: "driver-1", status: "ARRIVED_AT_PICKUP", driverProfile: { id: "driver-1", userId: "driver-user-1" } }],
      }),
    },
    hubIntakeRecord: { findFirst: async () => ({
      id: "intake-recovery-1",
      driverAssignmentHubRecovery: { id: "hub-recovery-record-1" },
      disposition: { id: "disposition-1", status: "HELD", nextDeliveryLegId: null },
    }) },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1",
    deliveryLegId: "leg-1",
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed and ready for onward movement.",
  }, "hub-operator-1");
  assert.equal(result.blocker, "HUB_RECOVERY_DISPOSITION_REQUIRED");
});


function recoveryHandoverFixture({ selectedDriverProfileId = "driver-1", selectedVehicleId = "vehicle-1" } = {}) {
  const recoveryLeg = {
    ...leg,
    metadata: { source: "DRV-05C-D2_HUB_RECOVERY", executionSnapshotId: "snapshot-recovery-1" },
    assignments: [{
      id: "driver-assignment-1", driverProfileId: "driver-1", vehicleId: "vehicle-1",
      status: "ARRIVED_AT_PICKUP",
      driverProfile: { id: "driver-1", userId: "driver-user-1" },
    }],
    partnerAssignments: [],
  };
  const intake = {
    id: "intake-recovery-1",
    driverAssignmentHubRecovery: { id: "hub-recovery-1" },
    disposition: {
      id: "disposition-recovery-1",
      status: "ROUTE_APPROVED",
      nextDeliveryLegId: recoveryLeg.id,
    },
  };
  const snapshot = {
    id: "snapshot-recovery-1",
    deliveryLegId: recoveryLeg.id,
    executorType: "PLATFORM_DRIVER",
    selectedDriverProfileId,
    selectedVehicleId,
  };
  return { recoveryLeg, intake, snapshot };
}

test("hub recovery handover initiation accepts only the driver pinned by the selected executor snapshot", async () => {
  const { recoveryLeg, intake, snapshot } = recoveryHandoverFixture();
  const { db } = tx({
    deliveryLeg: { findUnique: async () => recoveryLeg },
    hubPointOperator: { findUnique: async () => ({ isActive: true, role: "OPERATOR" }) },
    hubIntakeRecord: { findFirst: async () => intake },
    operationalCase: { findFirst: async () => null },
    deliveryLegExecutionSnapshot: { findUnique: async () => snapshot },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1",
    deliveryLegId: recoveryLeg.id,
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed and ready for onward movement.",
  }, "hub-operator-1");
  assert.equal(result.handover.status, "PENDING_CONFIRMATION");
});

test("hub recovery handover initiation rejects a driver different from the selected executor snapshot", async () => {
  const { recoveryLeg, intake, snapshot } = recoveryHandoverFixture({
    selectedDriverProfileId: "driver-2",
  });
  const { db } = tx({
    deliveryLeg: { findUnique: async () => recoveryLeg },
    hubPointOperator: { findUnique: async () => ({ isActive: true, role: "OPERATOR" }) },
    hubIntakeRecord: { findFirst: async () => intake },
    operationalCase: { findFirst: async () => null },
    deliveryLegExecutionSnapshot: { findUnique: async () => snapshot },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  const result = await service.createHandover({
    parcelBookingId: "booking-1",
    deliveryLegId: recoveryLeg.id,
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    conditionAtRelease: "Parcel sealed and ready for onward movement.",
  }, "hub-operator-1");
  assert.deepEqual(result, { blocker: "HUB_RECOVERY_EXECUTOR_MISMATCH" });
});

test("hub recovery custody confirmation revalidates the selected vehicle before releasing intake", async () => {
  const { recoveryLeg, intake, snapshot } = recoveryHandoverFixture({
    selectedVehicleId: "different-vehicle",
  });
  const handover = {
    id: "handover-recovery-valid",
    parcelBookingId: "booking-1",
    deliveryLegId: recoveryLeg.id,
    initiatedByUserId: "hub-operator-1",
    fromPartyType: "HUB",
    fromPartyId: "hub-1",
    toPartyType: "DRIVER",
    toPartyId: "driver-1",
    status: "PENDING_CONFIRMATION",
    expiresAt: new Date("2026-10-31T12:00:00.000Z"),
    parcelBooking: booking,
  };
  let intakeUpdates = 0;
  let dispositionUpdates = 0;
  const { db } = tx({
    custodyHandover: {
      findUnique: async () => handover,
      findFirst: async () => null,
      update: async ({ where, data }) => ({ id: where.id, ...handover, ...data }),
    },
    deliveryLeg: { findUnique: async () => recoveryLeg },
    hubIntakeRecord: {
      findFirst: async () => intake,
      update: async () => { intakeUpdates += 1; return {}; },
    },
    hubIntakeDisposition: {
      update: async () => { dispositionUpdates += 1; return {}; },
    },
    operationalCase: { findFirst: async () => null },
    deliveryLegExecutionSnapshot: { findUnique: async () => snapshot },
  });
  const service = createCustodyService({ prismaClient: db, clock: () => now });
  await assert.rejects(
    service.confirmHandover({ handoverId: handover.id, userId: "driver-user-1" }),
    error => error.code === "HUB_RECOVERY_EXECUTOR_MISMATCH",
  );
  assert.equal(intakeUpdates, 0);
  assert.equal(dispositionUpdates, 0);
});
