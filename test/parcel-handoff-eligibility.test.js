import test from "node:test";
import assert from "node:assert/strict";
import { validateParcelHandoffHubEligibility } from "../src/modules/parcels/parcel-handoff-eligibility.js";

const now = new Date("2026-12-24T12:00:00.000Z");
const pickupZone = {
  id: "zone-origin",
  state: { id: "state-origin" },
  coverageScope: "SELECTED_LGAS",
  lgaAssociations: [{ stateId: "state-origin", lgaId: "lga-origin" }],
};
const destinationZone = {
  id: "zone-destination",
  state: { id: "state-destination" },
  coverageScope: "SELECTED_LGAS",
  lgaAssociations: [{ stateId: "state-destination", lgaId: "lga-destination" }],
};
const pickupAdministrativeLocation = { stateId: "state-origin", lgaId: "lga-origin" };
const destinationAdministrativeLocation = { stateId: "state-destination", lgaId: "lga-destination" };
const packages = [{ packageCategory: "documents" }, { packageCategory: "electronics" }];

function makeHub(id, serviceZoneId, stateId, overrides = {}) {
  return {
    id,
    name: `${id} name`,
    status: "ACTIVE",
    partnerId: null,
    operatorVerificationStatus: "VERIFIED",
    acceptedParcelTypes: ["documents", "electronics"],
    publicServices: [{
      isDiscoverable: true,
      acceptsDropOff: true,
      supportsCollection: true,
      unavailableFrom: null,
      unavailableUntil: null,
    }],
    serviceZoneId,
    serviceZone: { id: serviceZoneId, stateId, isActive: true, availability: [{ id: "availability-1" }] },
    ...overrides,
  };
}

function transactionWith(hubs) {
  let args;
  return {
    tx: {
      hubPoint: {
        findMany: async input => {
          args = input;
          return hubs;
        },
      },
    },
    getArgs: () => args,
  };
}

test("validates both handoff roles in one transaction-scoped hub lookup", async () => {
  const origin = makeHub("hub-origin", "zone-origin", "state-origin");
  const destination = makeHub("hub-destination", "zone-destination", "state-destination");
  const { tx, getArgs } = transactionWith([origin, destination]);

  const result = await validateParcelHandoffHubEligibility({
    tx,
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: origin.id,
    recipientHandoffMode: "HUB_COLLECTION",
    recipientHubPointId: destination.id,
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    packages,
    now,
  });

  assert.deepEqual(getArgs().where.id.in, ["hub-origin", "hub-destination"]);
  assert.equal(getArgs().include.publicServices.where.serviceType, "PARCEL_DELIVERY");
  assert.deepEqual(result, {
    senderHub: { id: "hub-origin", name: "hub-origin name" },
    recipientHub: { id: "hub-destination", name: "hub-destination name" },
  });
  assert.equal("capacityConfig" in getArgs().include, false);
});

test("preserves address-to-address defaults without querying hubs", async () => {
  const { tx, getArgs } = transactionWith([]);
  const result = await validateParcelHandoffHubEligibility({
    tx,
    pickupZone,
    destinationZone,
    pickupAdministrativeLocation,
    destinationAdministrativeLocation,
    packages,
    now,
  });
  assert.deepEqual(result, { senderHub: null, recipientHub: null });
  assert.equal(getArgs(), undefined);
});

test("rejects a hub ID without the corresponding hub handoff mode", async () => {
  const { tx } = transactionWith([]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx,
      senderHubPointId: "hub-origin",
      pickupZone,
      destinationZone,
      pickupAdministrativeLocation,
      destinationAdministrativeLocation,
      packages,
      now,
    }),
    error => error.code === "VALIDATION_ERROR",
  );
});

test("rejects an active hub that does not advertise the requested public action", async () => {
  const hub = makeHub("hub-origin", "zone-origin", "state-origin", {
    publicServices: [{ isDiscoverable: true, acceptsDropOff: false, supportsCollection: true }],
  });
  const { tx } = transactionWith([hub]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: hub.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_ACTION_UNSUPPORTED",
  );
});

test("rejects a hub during its configured temporary unavailability window", async () => {
  const hub = makeHub("hub-origin", "zone-origin", "state-origin", {
    publicServices: [{
      isDiscoverable: true, acceptsDropOff: true, supportsCollection: true,
      unavailableFrom: new Date("2026-12-24T11:00:00.000Z"),
      unavailableUntil: new Date("2026-12-24T13:00:00.000Z"),
    }],
  });
  const { tx } = transactionWith([hub]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: hub.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_HUB_TEMPORARILY_UNAVAILABLE",
  );
});

test("rejects unverified independent hub operators and unverified partner-owned hubs", async () => {
  const independent = makeHub("hub-origin", "zone-origin", "state-origin", {
    operatorVerificationStatus: "PENDING",
  });
  const independentTx = transactionWith([independent]).tx;
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx: independentTx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: independent.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_OPERATOR_UNVERIFIED",
  );

  const partnerOwned = makeHub("hub-origin", "zone-origin", "state-origin", {
    partnerId: "partner-1",
    partner: { status: "ACTIVE", verificationStatus: "PENDING" },
  });
  const partnerTx = transactionWith([partnerOwned]).tx;
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx: partnerTx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: partnerOwned.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_OPERATOR_UNVERIFIED",
  );
});

test("rejects hubs outside the exact resolved endpoint State/LGA service zone", async () => {
  const wrongZone = makeHub("hub-origin", "another-zone", "state-origin");
  const { tx } = transactionWith([wrongZone]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: wrongZone.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_SERVICE_ZONE_MISMATCH",
  );
});

test("rejects hubs that do not accept every declared package category", async () => {
  const hub = makeHub("hub-origin", "zone-origin", "state-origin", {
    acceptedParcelTypes: ["documents"],
  });
  const { tx } = transactionWith([hub]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: hub.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_PACKAGE_CATEGORY_UNSUPPORTED",
  );
});

test("does not treat discovery as authority when the selected hub is missing or inactive", async () => {
  const { tx } = transactionWith([]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "deleted-hub",
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_HUB_UNAVAILABLE",
  );
});

test("rejects a service zone that does not explicitly cover the selected endpoint LGA", async () => {
  const hub = makeHub("hub-origin", "zone-origin", "state-origin");
  const { tx } = transactionWith([hub]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx,
      senderHandoffMode: "HUB_DROP_OFF",
      senderHubPointId: hub.id,
      pickupZone: { id: "zone-origin", state: { id: "state-origin" }, coverageScope: "SELECTED_LGAS", lgaAssociations: [] },
      destinationZone,
      pickupAdministrativeLocation,
      destinationAdministrativeLocation,
      packages,
      now,
    }),
    error => error.code === "PARCEL_HANDOFF_SERVICE_ZONE_MISMATCH",
  );
});

test("rejects a hub whose Parcel Delivery service zone has no effective availability", async () => {
  const hub = makeHub("hub-origin", "zone-origin", "state-origin", {
    serviceZone: { id: "zone-origin", stateId: "state-origin", isActive: true, availability: [] },
  });
  const { tx } = transactionWith([hub]);
  await assert.rejects(
    () => validateParcelHandoffHubEligibility({
      tx, senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: hub.id,
      pickupZone, destinationZone, pickupAdministrativeLocation,
      destinationAdministrativeLocation, packages, now,
    }),
    error => error.code === "PARCEL_HANDOFF_SERVICE_ZONE_UNAVAILABLE",
  );
});
