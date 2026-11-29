import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";

test("lists only the latest assessment group as current options while retaining quote history", async () => {
  const booking = {
    id: "booking-current-options",
    senderId: "sender-1",
    pricingSnapshot: { latestQuoteAssessment: { status: "QUOTED", assessmentGroupId: "group-new", routeMode: "END_TO_END", packageCount: 1 } },
  };
  const makeQuote = (id, version, group, status, total) => ({
    id, parcelBookingId: booking.id, version, assessmentGroupId: group, status, currency: "NGN",
    transportChargeMinor: BigInt(total - 200), collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: BigInt(total), chargeBreakdown: {},
    inputSnapshot: { routeSnapshot: { routeMode: "END_TO_END" } },
    expiresAt: new Date("2026-11-30T12:00:00Z"), offeredAt: new Date("2026-11-29T12:00:00Z"), acceptedAt: null,
  });
  const quotes = [
    makeQuote("quote-new-2", 8, "group-new", "OFFERED", 1700),
    makeQuote("quote-new-1", 7, "group-new", "OFFERED", 1200),
    makeQuote("quote-old", 6, "group-old", "SUPERSEDED", 1100),
  ];
  const service = createCustomerShipmentQuotesService({
    prismaClient: { parcelBooking: { findUnique: async () => booking }, shipmentQuote: { findMany: async () => quotes } },
  });

  const result = await service.listQuotes({ bookingId: booking.id, userId: booking.senderId, role: "CUSTOMER" });

  assert.equal(result.items.length, 3);
  assert.equal(result.currentAssessmentGroupId, "group-new");
  assert.deepEqual(result.currentOptions.map(option => option.id), ["quote-new-2", "quote-new-1"]);
  assert.equal(result.latestAssessment.assessmentGroupId, "group-new");
});

test("returns no current options when the latest assessment produced no quote", async () => {
  const booking = {
    id: "booking-no-current-options",
    senderId: "sender-1",
    pricingSnapshot: { latestQuoteAssessment: { status: "NO_COVERAGE", assessmentGroupId: "group-empty", packageCount: 1 } },
  };
  const quotes = [{
    id: "quote-old", parcelBookingId: booking.id, version: 2, assessmentGroupId: "group-old", status: "SUPERSEDED",
    currency: "NGN", transportChargeMinor: 900n, collectionChargeMinor: 0n, hubHandlingChargeMinor: 0n,
    destinationDeliveryChargeMinor: 0n, platformChargeMinor: 200n, otherChargesMinor: 0n,
    totalCustomerChargeMinor: 1100n, chargeBreakdown: {}, inputSnapshot: { routeSnapshot: { routeMode: "END_TO_END" } },
    expiresAt: new Date("2026-11-29T12:00:00Z"), offeredAt: new Date("2026-11-28T12:00:00Z"), acceptedAt: null,
  }];
  const service = createCustomerShipmentQuotesService({
    prismaClient: { parcelBooking: { findUnique: async () => booking }, shipmentQuote: { findMany: async () => quotes } },
  });

  const result = await service.listQuotes({ bookingId: booking.id, userId: booking.senderId, role: "CUSTOMER" });

  assert.equal(result.currentAssessmentGroupId, "group-empty");
  assert.deepEqual(result.currentOptions, []);
  assert.equal(result.items.length, 1);
  assert.equal(result.latestAssessment.status, "NO_COVERAGE");
});
