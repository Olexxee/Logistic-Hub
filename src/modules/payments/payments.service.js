import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { createPaymentsRepository } from "./payments.repository.js";
import { createNotificationsService } from "../notifications/notifications.service.js";
import { ServiceUnavailableError, ConflictError } from "../../shared/http/app-error.js";

export function createPaymentsService({ prismaClient, repository = createPaymentsRepository(prismaClient), notifications = createNotificationsService({ prismaClient }), secretKey = env.PAYSTACK_SECRET_KEY, enabled = env.PAYMENTS_ENABLED, refundsEnabled = env.REFUNDS_ENABLED, fetchImpl = fetch } = {}) {
  return {
    async initialize({ bookingType, bookingId, userId, idempotencyKey }) {
      if (!enabled) throw new ServiceUnavailableError("Online payments are disabled until the project owner approves activation.", "PAYMENTS_DISABLED");
      if (!secretKey) throw new ServiceUnavailableError("Paystack is not configured.", "PAYSTACK_NOT_CONFIGURED");
      if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 128) throw new ConflictError("A valid Idempotency-Key header is required.", "IDEMPOTENCY_KEY_REQUIRED");
      const booking = await repository.findBooking({ bookingType, bookingId, userId });
      if (!booking) throw new ConflictError("Booking was not found or is not owned by the authenticated user.", "BOOKING_NOT_PAYABLE");
      const assignment = booking.assignments?.[0];
      const manualOperationalQuote = bookingType === "PARCEL" && booking.pricingSnapshot?.source === "ADMIN_OPERATIONAL_TRIP";
      if (booking.status !== "AWAITING_PAYMENT" || (!assignment && !manualOperationalQuote) || booking.paymentStatus === "SUCCEEDED") throw new ConflictError("This booking is not awaiting payment.", "BOOKING_NOT_PAYABLE");
      const amountMinor = booking.customerPayableMinor;
      const driverAllocationMinor = assignment?.agreedFareMinor ?? 0n;
      if (amountMinor == null || amountMinor <= 0n || (assignment && assignment.agreedFareMinor <= 0n)
        || driverAllocationMinor > amountMinor || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new ConflictError("The payable amount is invalid.", "INVALID_PAYMENT_AMOUNT");
      }
      const isPlatformRouteBooking = bookingType === "PARCEL"
        && booking.pricingSnapshot?.source === "PLATFORM_ROUTE_RATE";
      if (isPlatformRouteBooking
        && booking.pricingSnapshot?.driverPayoutMinor !== assignment?.agreedFareMinor?.toString()) {
        throw new ConflictError("The reserved driver payout no longer matches the accepted platform tariff.", "DRIVER_PAYOUT_SNAPSHOT_MISMATCH");
      }
      const settlement = assignment?.driverProfile?.settlementAccounts?.[0];
      if (assignment && (!settlement?.externalAccountRef || settlement.status !== "ACTIVE")) throw new ConflictError("The assigned driver has no active Paystack settlement subaccount.", "DRIVER_SETTLEMENT_NOT_READY");
      const platformFeeMinor = amountMinor - driverAllocationMinor;
      if (manualOperationalQuote && BigInt(booking.pricingSnapshot.internalExecutionCostMinor ?? "0") > amountMinor) {
        throw new ConflictError("Operational execution costs exceed the accepted customer charge.", "OPERATIONAL_ALLOCATION_MISMATCH");
      }
      const reference = ("lh_" + bookingType.toLowerCase() + "_" + booking.id + "_" + idempotencyKey).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100);
      const attempt = await repository.createAttempt({
        ...(bookingType === "PARCEL" ? { parcelBookingId: booking.id } : { rideBookingId: booking.id }),
        provider: "PAYSTACK", providerReference: reference, idempotencyKey, status: "INITIALIZED",
        amountMinor, currency: booking.currency, driverAllocationMinor,
        platformAllocationMinor: manualOperationalQuote ? 0n : platformFeeMinor,
        driverSettlementAccountId: settlement?.id ?? null,
        splitConfigurationSnapshot: {
          ...(settlement ? { subaccount: settlement.externalAccountRef, transactionChargeMinor: platformFeeMinor.toString() } : {}),
          platformFeeModel: manualOperationalQuote ? "OPERATIONAL_CUSTOMER_FUNDS" : isPlatformRouteBooking ? "PLATFORM_RETAINED_REMAINDER" : "FIXED_CONNECTION_FEE",
          pricingSource: manualOperationalQuote ? "ADMIN_OPERATIONAL_TRIP" : isPlatformRouteBooking ? "PLATFORM_ROUTE_RATE" : "LEGACY_OR_RIDE_PRICING",
          driverPayoutMinor: driverAllocationMinor.toString(),
          ...(manualOperationalQuote ? { internalExecutionCostMinor: String(booking.pricingSnapshot.internalExecutionCostMinor ?? "0"), platformRevenueMinor: (amountMinor - BigInt(booking.pricingSnapshot.internalExecutionCostMinor ?? "0")).toString() } : {}),
          customerChargeMinor: amountMinor.toString(),
        },
      });
      if (attempt.amountMinor !== amountMinor || attempt.parcelBookingId !== (bookingType === "PARCEL" ? booking.id : null) || attempt.rideBookingId !== (bookingType === "RIDE" ? booking.id : null)) throw new ConflictError("The idempotency key was previously used for a different payment.", "IDEMPOTENCY_CONFLICT");
      if (attempt.providerPayload?.authorizationUrl) return { paymentAttemptId: attempt.id, reference: attempt.providerReference, authorizationUrl: attempt.providerPayload.authorizationUrl, accessCode: attempt.providerPayload.accessCode ?? null, amountMinor: amountMinor.toString(), currency: booking.currency, replay: true };
      const user = await repository.findUserEmail(userId);
      if (!user?.email) throw new ConflictError("A verified email address is required for payment.", "PAYMENT_EMAIL_REQUIRED");
      const response = await fetchImpl("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: { Authorization: "Bearer " + secretKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email: user.email, amount: Number(amountMinor), currency: booking.currency, reference: attempt.providerReference, ...(settlement ? { subaccount: settlement.externalAccountRef, transaction_charge: Number(platformFeeMinor) } : {}), metadata: { bookingType, bookingId: booking.id, paymentAttemptId: attempt.id } }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.status || !body?.data?.authorization_url) throw new ServiceUnavailableError("Paystack could not initialize this payment. Retry with the same idempotency key.", "PAYSTACK_INITIALIZATION_FAILED");
      await repository.saveAuthorization({ id: attempt.id, authorizationUrl: body.data.authorization_url, accessCode: body.data.access_code });
      return { paymentAttemptId: attempt.id, reference: attempt.providerReference, authorizationUrl: body.data.authorization_url, accessCode: body.data.access_code, amountMinor: amountMinor.toString(), currency: booking.currency, replay: false };
    },
    verifySignature(rawBody, signature) {
      if (!secretKey || typeof signature !== "string" || !rawBody) return false;
      const expected = createHmac("sha512", secretKey).update(rawBody).digest();
      let supplied;
      try { supplied = Buffer.from(signature, "hex"); } catch { return false; }
      return supplied.length === expected.length && timingSafeEqual(expected, supplied);
    },
    async handleWebhook({ payload, rawBody, signature }) {
      const isRefundEvent = payload.event === "refund.processed" || payload.event === "refund.failed";
      if (isRefundEvent && !refundsEnabled) throw new ServiceUnavailableError("Paystack refund webhook processing is disabled until refund activation is approved.", "REFUNDS_DISABLED");
      if (!isRefundEvent && !enabled) throw new ServiceUnavailableError("Paystack webhook processing is disabled until payment activation is approved.", "PAYMENTS_DISABLED");
      if (!this.verifySignature(rawBody, signature)) throw Object.assign(new Error("Invalid Paystack signature."), { statusCode: 401, code: "INVALID_WEBHOOK_SIGNATURE" });
      if (payload.event === "refund.processed" || payload.event === "refund.failed") {
        const status = payload.event === "refund.processed" ? "PROCESSED" : "FAILED";
        const providerReference = String(payload.data?.id ?? payload.data?.refund_reference ?? payload.data?.reference ?? "");
        if (!providerReference) return { accepted: true, ignored: true };
        const updated = await repository.updateRefundFromWebhook({ providerReference, status, providerResponse: { event: payload.event, id: providerReference } });
        return { accepted: true, updatedCount: updated.count };
      }
      if (payload.event === "charge.failed" && payload.data?.reference) {
        const reference = payload.data.reference;
        return repository.markFailed({
          reference,
          providerEventId: String(payload.data.id ?? reference),
          eventType: payload.event,
          payloadHash: createHash("sha256").update(rawBody).digest("hex"),
          providerPayload: { event: payload.event, reference, status: payload.data.status ?? "failed" },
        });
      }
      if (payload.event !== "charge.success" || payload.data?.status !== "success") return { accepted: true, ignored: true };
      const reference = payload.data.reference;
      const response = await fetchImpl("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), { headers: { Authorization: "Bearer " + secretKey } });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.status || body.data?.status !== "success") throw new ConflictError("Paystack transaction verification did not confirm success.", "PAYSTACK_TRANSACTION_UNVERIFIED");
      const providerEventId = String(payload.data.id ?? reference);
      const result = await repository.settle({
        reference, amountMinor: body.data.amount, currency: body.data.currency,
        providerPayload: { event: payload.event, reference, transactionId: providerEventId, channel: body.data.channel },
        providerEventId, eventType: payload.event,
        payloadHash: createHash("sha256").update(rawBody).digest("hex"),
      });
      if (result.status === "settled" && result.userId) {
        await notifications.createAndDeliver({
          userId: result.userId, type: "PAYMENT_CONFIRMED", title: "Payment confirmed",
          body: "Payment for booking " + result.publicReference + " was confirmed. Your assigned driver can now proceed.",
          data: { bookingType: result.bookingType, bookingId: result.bookingId, reference },
          deliveryKey: "payment-confirmed-" + reference, emailSubject: "Your Logistic Hub payment is confirmed",
        });
      } else if (result.status === "settled_after_cancellation" && result.userId) {
        await notifications.createAndDeliver({
          userId: result.userId, type: "PAYMENT_CAPTURED_AFTER_CANCELLATION", title: "Payment received after cancellation",
          body: "Payment for cancelled booking " + result.publicReference + " was received after cancellation. The booking remains cancelled; refund request " + result.refundRequestReference + " is awaiting staff review. Support reference: " + result.supportTicketReference + ".",
          data: { bookingType: result.bookingType, bookingId: result.bookingId, reference, refundRequestReference: result.refundRequestReference, supportTicketReference: result.supportTicketReference },
          deliveryKey: "payment-late-cancellation-" + reference, emailSubject: "Payment received after booking cancellation",
        });
      }
      return result;
    },
  };
}
