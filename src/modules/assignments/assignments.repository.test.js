import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedAssignmentTransition, MAX_VERIFICATION_CODE_ATTEMPTS, requiresHubCustodyVerification, isRecipientDeliveryAttemptEligible } from "./assignments.repository.js";

test("assignment lifecycle accepts only the next legal driver transition", () => {
 assert.equal(isAllowedAssignmentTransition("ACCEPTED", "ARRIVED_AT_PICKUP"), true);
 assert.equal(isAllowedAssignmentTransition("PICKUP_CONFIRMED", "IN_PROGRESS"), true);
 assert.equal(isAllowedAssignmentTransition("IN_PROGRESS", "ARRIVED_AT_DESTINATION"), true);
});

test("assignment lifecycle rejects skipped, repeated and terminal transitions", () => {
 assert.equal(isAllowedAssignmentTransition("ACCEPTED", "IN_PROGRESS"), false);
 assert.equal(isAllowedAssignmentTransition("ARRIVED_AT_PICKUP", "ARRIVED_AT_PICKUP"), false);
 assert.equal(isAllowedAssignmentTransition("COMPLETED", "ARRIVED_AT_PICKUP"), false);
 assert.equal(isAllowedAssignmentTransition("CANCELLED", "IN_PROGRESS"), false);
});

test("verification codes have a bounded failed-attempt budget", () => {
 assert.equal(MAX_VERIFICATION_CODE_ATTEMPTS, 5);
});

test("HAT hub-origin pickup requires hub custody confirmation instead of driver pickup code", () => {
 const leg = { originHubPointId: "origin-hub", destinationHubPointId: null, metadata: { pricingSource: "PLATFORM_OPERATIONAL_TARIFF", requiresOperationalReview: true } };
 assert.equal(requiresHubCustodyVerification(leg, "PICKUP"), true);
 assert.equal(requiresHubCustodyVerification(leg, "DELIVERY"), false);
});

test("HAT hub-destination delivery requires receiving hub custody confirmation instead of recipient code", () => {
 const leg = { originHubPointId: null, destinationHubPointId: "destination-hub", metadata: { pricingSource: "PLATFORM_OPERATIONAL_TARIFF", requiresOperationalReview: true } };
 assert.equal(requiresHubCustodyVerification(leg, "PICKUP"), false);
 assert.equal(requiresHubCustodyVerification(leg, "DELIVERY"), true);
});

test("HAT final-mile delivery to the recipient retains recipient verification", () => {
 const leg = { originHubPointId: "origin-hub", destinationHubPointId: null, metadata: { pricingSource: "PLATFORM_OPERATIONAL_TARIFF", requiresOperationalReview: true } };
 assert.equal(requiresHubCustodyVerification(leg, "DELIVERY"), false);
});

test("legacy routes retain their existing pickup and delivery verification flow", () => {
 const leg = { originHubPointId: "origin-hub", destinationHubPointId: "destination-hub", metadata: { pricingSource: "PLATFORM_ROUTE_RATE" } };
 assert.equal(requiresHubCustodyVerification(leg, "PICKUP"), false);
 assert.equal(requiresHubCustodyVerification(leg, "DELIVERY"), false);
});

test("failed recipient delivery attempts are limited to an arrived final-mile parcel assignment", () => {
 const base = { parcelBookingId: "booking-1", status: "ARRIVED_AT_DESTINATION", deliveryLeg: { type: "FINAL_MILE", destinationHubPointId: null } };
 assert.equal(isRecipientDeliveryAttemptEligible(base), true);
 assert.equal(isRecipientDeliveryAttemptEligible({ ...base, status: "IN_PROGRESS" }), false);
 assert.equal(isRecipientDeliveryAttemptEligible({ ...base, deliveryLeg: { type: "HUB_TRANSFER", destinationHubPointId: null } }), false);
 assert.equal(isRecipientDeliveryAttemptEligible({ ...base, deliveryLeg: { type: "FINAL_MILE", destinationHubPointId: "hub-1" } }), false);
 assert.equal(isRecipientDeliveryAttemptEligible({ ...base, parcelBookingId: null }), false);
});
