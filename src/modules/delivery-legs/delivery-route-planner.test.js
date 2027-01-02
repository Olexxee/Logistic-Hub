import test from "node:test";
import assert from "node:assert/strict";
import { resolveDeliveryRoute } from "./delivery-route-planner.js";

const booking = overrides => ({
  id: "booking-1",
  senderHandoffMode: "HUB_DROP_OFF",
  senderHubPointId: "hub-origin",
  pickupServiceZoneId: "zone-origin",
  destinationServiceZoneId: "zone-destination",
  pickupLatitude: 6.5,
  pickupLongitude: 3.3,
  destinationLatitude: 7.5,
  destinationLongitude: 4.3,
  packages: [{ packageCategory: "documents", weightGrams: 500 }],
  ...overrides,
});

const originHub = {
  id: "hub-origin", name: "Origin Hub", serviceZoneId: "zone-origin",
  latitude: 6.6, longitude: 3.4, status: "ACTIVE",
  operatorVerificationStatus: "VERIFIED", acceptedParcelTypes: ["documents"], capacityConfig: { maxParcels: 10 },
};
const destinationHub = {
  id: "hub-destination", name: "Destination Hub", serviceZoneId: "zone-destination",
  latitude: 7.4, longitude: 4.2, status: "ACTIVE",
  operatorVerificationStatus: "VERIFIED",
  acceptedParcelTypes: ["documents"],
  capacityConfig: { maxParcels: 10 },
};

function txFor({ sameState = false, hubs = [destinationHub] } = {}) {
  return {
    serviceZone: {
      findMany: async () => [
        { id: "zone-origin", code: "ORG", name: "Origin", stateId: "state-origin" },
        { id: "zone-destination", code: "DST", name: "Destination", stateId: sameState ? "state-origin" : "state-destination" },
      ],
    },
    hubPoint: {
      findFirst: async () => originHub,
      findMany: async ({ where } = {}) => [originHub, ...hubs]
        .filter(hub => !where?.id?.in || where.id.in.includes(hub.id))
        .filter(hub => !where?.serviceZoneId
          || (typeof where.serviceZoneId === "string"
            ? hub.serviceZoneId === where.serviceZoneId
            : where.serviceZoneId.in?.includes(hub.serviceZoneId))),
    },
  };
}

test("same-State sender hub drop-off creates one hub-origin FINAL_MILE leg and no pickup leg", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor({ sameState: true }),
    booking: booking(),
  });
  assert.equal(route.routeMode, "HUB_DROP_OFF_DIRECT");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub, null);
  assert.equal(route.legs.length, 1);
  assert.equal(route.legs[0].type, "FINAL_MILE");
  assert.equal(route.legs[0].originHubPointId, "hub-origin");
  assert.equal(route.legs[0].destinationHubPointId, null);
});

test("cross-State sender hub drop-off starts at the selected hub and uses a destination hub", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor(),
    booking: booking(),
  });
  assert.equal(route.routeMode, "HUB_DROP_OFF_HUB_ASSISTED");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub.id, "hub-destination");
  assert.deepEqual(route.legs.map(leg => leg.type), ["INTERSTATE_TRANSPORT", "FINAL_MILE"]);
  assert.equal(route.legs[0].originHubPointId, "hub-origin");
  assert.equal(route.legs[0].destinationHubPointId, "hub-destination");
  assert.equal(route.legs[1].originHubPointId, "hub-destination");
  assert.equal(route.legs[1].destinationHubPointId, null);
});

test("quote acceptance rejects a changed selected origin hub instead of substituting it", async () => {
  const tx = txFor();
  const snapshot = {
    routeMode: "HUB_DROP_OFF_HUB_ASSISTED",
    legs: [
      {
        sequence: 1, type: "INTERSTATE_TRANSPORT",
        originServiceZoneId: "zone-origin", destinationServiceZoneId: "zone-destination",
        originHubPointId: "different-origin", destinationHubPointId: "hub-destination",
        origin: { latitude: 6.6, longitude: 3.4 },
        destination: { latitude: 7.4, longitude: 4.2 },
      },
      {
        sequence: 2, type: "FINAL_MILE",
        originServiceZoneId: "zone-destination", destinationServiceZoneId: "zone-destination",
        originHubPointId: "hub-destination", destinationHubPointId: null,
        origin: { latitude: 7.4, longitude: 4.2 },
        destination: { latitude: 7.5, longitude: 4.3 },
      },
    ],
  };
  await assert.rejects(
    resolveDeliveryRoute({
      tx,
      booking: booking(),
      routeModeOverride: snapshot.routeMode,
      routeSnapshot: snapshot,
    }),
    error => error.code === "DELIVERY_ROUTE_SNAPSHOT_INVALID",
  );
});

test("quote acceptance preserves the exact selected origin and destination hub pair", async () => {
  const snapshot = {
    routeMode: "HUB_DROP_OFF_HUB_ASSISTED",
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: "hub-origin",
    legs: [
      {
        sequence: 1, type: "INTERSTATE_TRANSPORT",
        originServiceZoneId: "zone-origin", destinationServiceZoneId: "zone-destination",
        originHubPointId: "hub-origin", destinationHubPointId: "hub-destination",
        origin: { latitude: 6.6, longitude: 3.4 },
        destination: { latitude: 7.4, longitude: 4.2 },
      },
      {
        sequence: 2, type: "FINAL_MILE",
        originServiceZoneId: "zone-destination", destinationServiceZoneId: "zone-destination",
        originHubPointId: "hub-destination", destinationHubPointId: null,
        origin: { latitude: 7.4, longitude: 4.2 },
        destination: { latitude: 7.5, longitude: 4.3 },
      },
    ],
  };
  const route = await resolveDeliveryRoute({
    tx: txFor(),
    booking: booking(),
    routeModeOverride: snapshot.routeMode,
    routeSnapshot: snapshot,
  });
  assert.equal(route.routeMode, snapshot.routeMode);
  assert.equal(route.senderHubPointId, "hub-origin");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub.id, "hub-destination");
  assert.deepEqual(route.legs.map(leg => leg.type), ["INTERSTATE_TRANSPORT", "FINAL_MILE"]);
});

test("same-State quote acceptance pins the selected hub as the only leg origin", async () => {
  const snapshot = {
    routeMode: "HUB_DROP_OFF_DIRECT",
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: "hub-origin",
    legs: [{
      sequence: 1, type: "FINAL_MILE",
      originServiceZoneId: "zone-origin", destinationServiceZoneId: "zone-destination",
      originHubPointId: "hub-origin", destinationHubPointId: null,
      origin: { latitude: 6.6, longitude: 3.4 },
      destination: { latitude: 7.5, longitude: 4.3 },
    }],
  };
  const route = await resolveDeliveryRoute({
    tx: txFor({ sameState: true }),
    booking: booking(),
    routeModeOverride: snapshot.routeMode,
    routeSnapshot: snapshot,
  });
  assert.equal(route.routeMode, snapshot.routeMode);
  assert.equal(route.senderHubPointId, "hub-origin");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub, null);
  assert.equal(route.legs.length, 1);
  assert.equal(route.legs[0].type, "FINAL_MILE");
});

test("same-State address pickup to recipient collection creates one LOCAL_PICKUP leg ending at the selected hub", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor({ sameState: true }),
    booking: booking({
      senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null,
      recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination",
      pickupLgaId: "lga-1", destinationLgaId: "lga-1",
    }),
  });
  assert.equal(route.routeMode, "HUB_COLLECTION_DIRECT");
  assert.equal(route.originHub, null);
  assert.equal(route.destinationHub.id, "hub-destination");
  assert.deepEqual(route.legs.map(leg => leg.type), ["LOCAL_PICKUP"]);
  assert.equal(route.legs[0].originHubPointId, null);
  assert.equal(route.legs[0].destinationHubPointId, "hub-destination");
});

test("cross-State address pickup to recipient collection routes through an origin hub and stops at the selected destination hub", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor(),
    booking: booking({ senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null, recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination" }),
  });
  assert.equal(route.routeMode, "HUB_COLLECTION_HUB_ASSISTED");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub.id, "hub-destination");
  assert.deepEqual(route.legs.map(leg => leg.type), ["LOCAL_PICKUP", "INTERSTATE_TRANSPORT"]);
  assert.equal(route.legs[0].destinationHubPointId, "hub-origin");
  assert.equal(route.legs[1].originHubPointId, "hub-origin");
  assert.equal(route.legs[1].destinationHubPointId, "hub-destination");
});

test("same-State sender hub drop-off to recipient collection uses HUB_TRANSFER", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor({ sameState: true }),
    booking: booking({ recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination" }),
  });
  assert.equal(route.routeMode, "HUB_COLLECTION_DIRECT");
  assert.deepEqual(route.legs.map(leg => leg.type), ["HUB_TRANSFER"]);
  assert.equal(route.legs[0].originHubPointId, "hub-origin");
  assert.equal(route.legs[0].destinationHubPointId, "hub-destination");
});

test("cross-State sender hub drop-off to recipient collection uses one interstate leg and no final-mile leg", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor(),
    booking: booking({ recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination" }),
  });
  assert.equal(route.routeMode, "HUB_COLLECTION_HUB_ASSISTED");
  assert.deepEqual(route.legs.map(leg => leg.type), ["INTERSTATE_TRANSPORT"]);
  assert.equal(route.legs[0].originHubPointId, "hub-origin");
  assert.equal(route.legs[0].destinationHubPointId, "hub-destination");
});

test("recipient collection route fails closed when the selected destination hub is unavailable", async () => {
  await assert.rejects(
    resolveDeliveryRoute({
      tx: txFor({ hubs: [] }),
      booking: booking({
        recipientHandoffMode: "HUB_COLLECTION",
        recipientHubPointId: "hub-destination",
      }),
    }),
    error => error.code === "DELIVERY_ROUTE_SNAPSHOT_INVALID",
  );
});

test("same-State cross-LGA address pickup uses a local pickup hub and a same-State HUB_TRANSFER", async () => {
  const route = await resolveDeliveryRoute({
    tx: txFor({ sameState: true }),
    booking: booking({
      senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null,
      recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination",
      pickupLgaId: "lga-origin", destinationLgaId: "lga-destination",
    }),
  });
  assert.equal(route.routeMode, "HUB_COLLECTION_DIRECT");
  assert.equal(route.originHub.id, "hub-origin");
  assert.equal(route.destinationHub.id, "hub-destination");
  assert.deepEqual(route.legs.map(leg => leg.type), ["LOCAL_PICKUP", "HUB_TRANSFER"]);
  assert.equal(route.legs[0].destinationHubPointId, "hub-origin");
  assert.equal(route.legs[1].originHubPointId, "hub-origin");
  assert.equal(route.legs[1].destinationHubPointId, "hub-destination");
});
