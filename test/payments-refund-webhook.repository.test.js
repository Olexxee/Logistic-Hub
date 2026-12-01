import test from "node:test";
import assert from "node:assert/strict";
import { createPaymentsRepository } from "../src/modules/payments/payments.repository.js";

function fixture({ refundedTotal = 4300n, bookingStatus = "CANCELLATION_PENDING" } = {}) {
  const refund = {
    id: "refund-1", publicReference: "RF-CANCEL-TEST", providerReference: "87654",
    paymentAttemptId: "payment-1", parcelBookingId: "parcel-1", rideBookingId: null,
    amountMinor: 4300n, currency: "NGN", status: "PROCESSING",
    paymentAttempt: {
      id: "payment-1", amountMinor: 4300n, platformAllocationMinor: 500n,
      parcelBookingId: "parcel-1", rideBookingId: null, status: "SUCCEEDED",
    },
  };
  const booking = { id: "parcel-1", status: bookingStatus, paymentStatus: "SUCCEEDED" };
  const calls = { audits: [], bookingEvents: [], paymentAttemptUpdates: [], bookingUpdates: [] };
  const tx = {
    refundRequest: {
      findUnique: async () => refund,
      updateMany: async ({ data }) => {
        if (refund.status !== "PROCESSING") return { count: 0 };
        Object.assign(refund, data);
        return { count: 1 };
      },
      aggregate: async () => ({ _sum: { amountMinor: refundedTotal } }),
    },
    operationalAuditEvent: { create: async ({ data }) => { calls.audits.push(data); return data; } },
    paymentAttempt: { update: async ({ data }) => { calls.paymentAttemptUpdates.push(data); Object.assign(refund.paymentAttempt, data); } },
    parcelBooking: {
      findUnique: async () => ({ ...booking }),
      update: async ({ data }) => { calls.bookingUpdates.push(data); Object.assign(booking, data); return booking; },
    },
    bookingEvent: { create: async ({ data }) => { calls.bookingEvents.push(data); return data; } },
    ledgerEntry: { findFirst: async () => ({ id: "already-posted" }) },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  return { refund, booking, calls, repository: createPaymentsRepository(prismaClient) };
}

test("provider-confirmed full refund reverses payment and finalizes a pending cancellation", async () => {
  const { refund, booking, calls, repository } = fixture();
  const result = await repository.updateRefundFromWebhook({
    providerReference: "87654",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "87654" },
  });
  assert.deepEqual(result, { count: 1 });
  assert.equal(refund.status, "PROCESSED");
  assert.equal(refund.paymentAttempt.status, "REVERSED");
  assert.equal(booking.paymentStatus, "REVERSED");
  assert.equal(booking.status, "CANCELLED");
  assert.equal(calls.paymentAttemptUpdates.length, 1);
  assert.equal(calls.bookingUpdates[0].status, "CANCELLED");
  assert.equal(calls.bookingEvents[0].eventType, "CANCELLATION_APPROVED");
  assert.equal(calls.audits[0].action, "REFUND_PROVIDER_CONFIRMED");

  const replay = await repository.updateRefundFromWebhook({
    providerReference: "87654",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "87654" },
  });
  assert.deepEqual(replay, { count: 0 });
  assert.equal(calls.bookingEvents.length, 1);
});

test("partial refund does not reverse the payment or cancel the booking", async () => {
  const { refund, booking, calls, repository } = fixture({ refundedTotal: 2000n });
  const result = await repository.updateRefundFromWebhook({
    providerReference: "87654",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "87654" },
  });
  assert.deepEqual(result, { count: 1 });
  assert.equal(refund.status, "PROCESSED");
  assert.equal(refund.paymentAttempt.status, "SUCCEEDED");
  assert.equal(booking.paymentStatus, "SUCCEEDED");
  assert.equal(booking.status, "CANCELLATION_PENDING");
  assert.equal(calls.paymentAttemptUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.bookingEvents.length, 0);
});


function reversedPaymentWebhookFixture({ attemptStatus = "REVERSED", bookingPaymentStatus = "REVERSED", bookingStatus = "CANCELLED" } = {}) {
  const attempt = {
    id: "payment-reversed-1",
    parcelBookingId: "parcel-reversed-1",
    rideBookingId: null,
    providerReference: "PAY-REVERSED-1",
    status: attemptStatus,
    amountMinor: 4300n,
    currency: "NGN",
    platformAllocationMinor: 500n,
    splitConfigurationSnapshot: {},
  };
  const booking = {
    id: "parcel-reversed-1",
    senderId: "customer-1",
    publicReference: "LH-PARCEL-REVERSED-1",
    status: bookingStatus,
    paymentStatus: bookingPaymentStatus,
    pricingSnapshot: {},
  };
  const calls = { eventUpdates: [], attemptUpdates: [], bookingUpdates: [], audits: [] };
  const tx = {
    providerWebhookEvent: {
      findUnique: async () => null,
      create: async () => ({}),
      update: async ({ data }) => { calls.eventUpdates.push(data); return data; },
    },
    paymentAttempt: {
      findUnique: async () => attempt,
      update: async ({ data }) => { calls.attemptUpdates.push(data); Object.assign(attempt, data); return attempt; },
    },
    parcelBooking: {
      findUnique: async () => booking,
      updateMany: async ({ where, data }) => { calls.bookingUpdates.push({ where, data }); return { count: 0 }; },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  };
  const repository = createPaymentsRepository({ $transaction: async callback => callback(tx) });
  return { attempt, booking, calls, repository };
}

test("late charge.failed webhook cannot downgrade a fully reversed payment", async () => {
  const { attempt, booking, calls, repository } = reversedPaymentWebhookFixture();
  const result = await repository.markFailed({
    reference: "PAY-REVERSED-1",
    providerEventId: "evt-late-failed",
    eventType: "charge.failed",
    payloadHash: "hash-failed",
    providerPayload: { event: "charge.failed", reference: "PAY-REVERSED-1" },
  });
  assert.equal(result.status, "reconciliation_required");
  assert.equal(attempt.status, "REVERSED");
  assert.equal(booking.paymentStatus, "REVERSED");
  assert.equal(calls.attemptUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.match(calls.eventUpdates[0].processingError, /fully reversed/);
  assert.equal(calls.audits[0].action, "PAYMENT_WEBHOOK_AFTER_REVERSAL_REQUIRES_RECONCILIATION");
});

test("late verified charge.success webhook cannot restore a fully reversed payment", async () => {
  const { attempt, booking, calls, repository } = reversedPaymentWebhookFixture();
  const result = await repository.settle({
    reference: "PAY-REVERSED-1",
    amountMinor: 4300n,
    currency: "NGN",
    providerPayload: { event: "charge.success", reference: "PAY-REVERSED-1" },
    providerEventId: "evt-late-success",
    eventType: "charge.success",
    payloadHash: "hash-success",
  });
  assert.equal(result.status, "reconciliation_required");
  assert.equal(attempt.status, "REVERSED");
  assert.equal(booking.paymentStatus, "REVERSED");
  assert.equal(calls.attemptUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.match(calls.eventUpdates[0].processingError, /fully reversed/);
  assert.equal(calls.audits[0].action, "PAYMENT_WEBHOOK_AFTER_REVERSAL_REQUIRES_RECONCILIATION");
});

test("verified charge.success cannot restore a booking whose payment is reversed", async () => {
  const { attempt, booking, calls, repository } = reversedPaymentWebhookFixture({
    attemptStatus: "PENDING",
    bookingPaymentStatus: "REVERSED",
  });
  const result = await repository.settle({
    reference: "PAY-REVERSED-1",
    amountMinor: 4300n,
    currency: "NGN",
    providerPayload: { event: "charge.success", reference: "PAY-REVERSED-1" },
    providerEventId: "evt-booking-already-reversed",
    eventType: "charge.success",
    payloadHash: "hash-success",
  });
  assert.equal(result.status, "reconciliation_required");
  assert.equal(attempt.status, "PENDING");
  assert.equal(booking.paymentStatus, "REVERSED");
  assert.equal(calls.attemptUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.audits.length, 1);
});


test("verified charge.success for a non-payable booking state is held for reconciliation", async () => {
  const { attempt, booking, calls, repository } = reversedPaymentWebhookFixture({
    attemptStatus: "PENDING",
    bookingPaymentStatus: "INITIALIZED",
    bookingStatus: "COMPLETED",
  });
  const result = await repository.settle({
    reference: "PAY-REVERSED-1",
    amountMinor: 4300n,
    currency: "NGN",
    providerPayload: { event: "charge.success", reference: "PAY-REVERSED-1" },
    providerEventId: "evt-completed-booking",
    eventType: "charge.success",
    payloadHash: "hash-success",
  });
  assert.equal(result.status, "reconciliation_required");
  assert.equal(result.reason, "BOOKING_STATE_NOT_SETTLEABLE");
  assert.equal(attempt.status, "PENDING");
  assert.equal(booking.status, "COMPLETED");
  assert.equal(booking.paymentStatus, "INITIALIZED");
  assert.equal(calls.attemptUpdates.length, 0);
  assert.equal(calls.bookingUpdates.length, 0);
  assert.equal(calls.audits[0].action, "PAYMENT_SUCCESS_WITH_UNEXPECTED_BOOKING_STATE_REQUIRES_RECONCILIATION");
});
