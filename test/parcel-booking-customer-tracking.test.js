import test from "node:test";
import assert from "node:assert/strict";
import { createParcelBookingsService } from "../src/modules/parcels/parcel-bookings.service.js";

const now = new Date("2026-11-26T12:00:00.000Z");

test("customer tracking exposes persisted route mode, ordered legs, safe assignment and confirmed custody facts", async () => {
  let received;
  const repository = {
    findCustomerTrackingByBookingId: async (bookingId, senderId) => {
      received = { bookingId, senderId };
      return {
        id: "booking_1",
        publicReference: "LH-PCL-ABC123",
        status: "AWAITING_PARTNER_ASSIGNMENT",
        paymentStatus: "INITIALIZED",
        pricingSnapshot: {
          routeSnapshot: {
            routeMode: "HUB_ASSISTED",
            originHub: { id: "hub_origin", name: "Ikeja Hub" },
            destinationHub: { id: "hub_destination", name: "Osogbo Hub" },
          },
          executionReadiness: { status: "NOT_ASSESSED", reason: "internal reason must not leak" },
          source: "PLATFORM_OPERATIONAL_TARIFF",
          secretCommercialData: "must not leak",
        },
        createdAt: now,
        updatedAt: now,
        events: [
          { id: "event_1", eventType: "PARCEL_BOOKING_CREATED", toStatus: "DRAFT", createdAt: now },
          { id: "event_2", eventType: "INTERNAL_RISK_REVIEW", toStatus: "INTERNAL_REVIEW", createdAt: now },
          { id: "event_matching", eventType: "BOOKING_MATCHING_STARTED", toStatus: "MATCHING", createdAt: now },
          { id: "event_3", eventType: "CUSTOMER_SHIPMENT_QUOTE_ACCEPTED", toStatus: "AWAITING_PARTNER_ASSIGNMENT", createdAt: now },
        ],
        deliveryLegs: [{
          id: "leg_1", sequence: 1, type: "LOCAL_PICKUP", status: "PLANNED",
          originServiceZone: { id: "zone_1", name: "Ikeja" },
          destinationServiceZone: { id: "zone_2", name: "Ikeja Central" },
          originHubPoint: { id: "hub_origin", name: "Ikeja Hub" },
          destinationHubPoint: null,
          plannedAt: null, assignedAt: null, pickedUpAt: null, startedAt: null,
          completedAt: null, updatedAt: now,
          assignments: [{ status: "CANCELLED", acceptedAt: null, pickupAt: null, startedAt: null, completedAt: null }],
          partnerAssignments: [{
            status: "ACCEPTED", assignedAt: now, acceptedAt: now, startedAt: null, completedAt: null,
            partner: { displayName: "Verified Carrier" },
          }],
        }],
        custodyHandovers: [{
          id: "handover_1", deliveryLegId: "leg_1", fromPartyType: "DRIVER",
          toPartyType: "HUB", confirmedAt: now, hubPoint: { name: "Ikeja Hub" },
          evidence: { privateEvidenceUri: "secret" },
          rejectionReason: "private",
        }],
        hubIntakeRecords: [{
          id: "intake_1", deliveryLegId: "leg_1", receivedAt: now,
          hubPoint: { name: "Ikeja Hub" }, evidence: { internalEvidenceUri: "secret" },
        }],
      };
    },
  };
  const service = createParcelBookingsService({ repository });
  const result = await service.getCustomerTracking({ bookingId: "booking_1", userId: "sender_1" });

  assert.deepEqual(received, { bookingId: "booking_1", senderId: "sender_1" });
  assert.equal(result.route.mode, "HUB_ASSISTED");
  assert.equal(result.route.executionReadiness, "NOT_ASSESSED");
  assert.equal(result.route.operationalPlanStatus, "PRICED_AWAITING_EXECUTION_REVIEW");
  assert.equal(result.legs[0].partnerAssignment.partnerDisplayName, "Verified Carrier");
  assert.equal(result.legs[0].driverAssignment.status, "CANCELLED");
  assert.equal(result.events.length, 3);
  assert.equal(result.events.some(event => event.status === "MATCHING" && event.message === "We are finding an available delivery provider"), true);
  assert.equal(result.events.some(event => event.status === "INTERNAL_REVIEW"), false);
  assert.equal(result.events[0].type, "BOOKING_STATUS");
  assert.equal(result.custodyEvents.length, 2);
  assert.equal(JSON.stringify(result).includes("secret"), false);
  assert.equal(JSON.stringify(result).includes("rejectionReason"), false);
});

test("customer tracking does not invent route mode or execution readiness when no accepted route snapshot exists", async () => {
  const repository = {
    findCustomerTrackingByBookingId: async () => ({
      id: "booking_draft",
      publicReference: "LH-PCL-DRAFT",
      status: "DRAFT",
      paymentStatus: "INITIALIZED",
      pricingSnapshot: { status: "AWAITING_ROUTE_QUOTE" },
      createdAt: now,
      updatedAt: now,
      events: [],
      deliveryLegs: [],
      custodyHandovers: [],
      hubIntakeRecords: [],
    }),
  };
  const service = createParcelBookingsService({ repository });
  const result = await service.getCustomerTracking({ bookingId: "booking_draft", userId: "sender_1" });
  assert.equal(result.route.mode, null);
  assert.equal(result.route.executionReadiness, "UNKNOWN");
  assert.deepEqual(result.legs, []);
});

test("customer tracking returns not found when booking is not owned by the authenticated sender", async () => {
  const repository = { findCustomerTrackingByBookingId: async () => null };
  const service = createParcelBookingsService({ repository });
  assert.equal(await service.getCustomerTracking({ bookingId: "booking_2", userId: "other_sender" }), null);
});
