import test from "node:test";
import assert from "node:assert/strict";
import { assessPlatformOperationalTariffs } from "./platform-operational-tariff-assessment.service.js";

const now = new Date("2026-11-13T12:00:00.000Z");
const route = {
  routeMode: "HUB_ASSISTED",
  legs: [
    { sequence: 1, type: "LOCAL_PICKUP", originServiceZoneId: "zone-a", destinationHubPointId: "hub-a" },
    { sequence: 2, type: "INTERSTATE_TRANSPORT", originHubPointId: "hub-a", destinationHubPointId: "hub-b" },
    { sequence: 3, type: "FINAL_MILE", destinationServiceZoneId: "zone-b", originHubPointId: "hub-b" },
  ],
};
const packages = [{ id: "pkg-1", packageCategory: "other", weightGrams: 1500, lengthMm: 10, widthMm: 10, heightMm: 10 }];

function tariff(scope, legType, locator, id, charge) {
  return {
    id, version: 1, scope, legType, operationType: null, status: "ACTIVE",
    serviceZoneId: locator.serviceZoneId ?? null,
    geographicEndpointId: locator.geographicEndpointId ?? null,
    originHubPointId: locator.originHubPointId ?? null,
    destinationHubPointId: locator.destinationHubPointId ?? null,
    hubPointId: null, parcelCategory: "other",
    minWeightGrams: 1001, maxWeightGrams: 3000,
    maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
    currency: "NGN", customerChargeMinor: BigInt(charge),
    platformChargeMinor: 100n, effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveUntil: null,
  };
}

function client({ missingAvailability = false, duplicatePickup = false } = {}) {
  const tariffs = [
    tariff("LOCAL_ZONE", "LOCAL_PICKUP", { serviceZoneId: "zone-a" }, "pickup", 1000),
    tariff("HUB_PAIR", "INTERSTATE_TRANSPORT", { originHubPointId: "hub-a", destinationHubPointId: "hub-b" }, "linehaul", 2000),
    tariff("LOCAL_ZONE", "FINAL_MILE", { serviceZoneId: "zone-b" }, "final", 3000),
  ];
  if (duplicatePickup) tariffs.push({ ...tariffs[0], id: "pickup-duplicate" });
  return {
    platformOperationalTariffAvailability: {
      findFirst: async ({ where }) => missingAvailability && where.scope === "HUB_PAIR" ? null : ({ isEnabled: true, startsAt: null, endsAt: null }),
    },
    platformOperationalTariff: {
      findMany: async ({ where }) => tariffs.filter(t =>
        t.scope === where.scope && t.legType === where.legType
        && t.serviceZoneId === where.serviceZoneId
        && t.originHubPointId === where.originHubPointId
        && t.destinationHubPointId === where.destinationHubPointId
        && where.parcelCategory.in.includes(t.parcelCategory)
        && t.currency === where.currency
        && t.status === "ACTIVE" && t.effectiveFrom <= now),
    },
  };
}

test("assesses each resolved local and directed hub-pair leg without choosing topology", async () => {
  const tx = client();
  const tariffs = [
    tariff("LOCAL_ZONE", "LOCAL_PICKUP", { serviceZoneId: "zone-a" }, "pickup", 1000),
    tariff("HUB_PAIR", "INTERSTATE_TRANSPORT", { originHubPointId: "hub-a", destinationHubPointId: "hub-b" }, "linehaul", 2000),
    tariff("LOCAL_ZONE", "FINAL_MILE", { serviceZoneId: "zone-b" }, "final", 3000),
  ];
  tx.platformOperationalTariff.findMany = async ({ where }) => tariffs.filter(t =>
    t.scope === where.scope && t.legType === where.legType
    && t.serviceZoneId === where.serviceZoneId
    && t.originHubPointId === where.originHubPointId
    && t.destinationHubPointId === where.destinationHubPointId
    && t.parcelCategory === "other" && t.currency === where.currency && t.status === "ACTIVE");
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.equal(result.legs.length, 3);
  assert.equal(result.routeSnapshot.routePlanVersion, 1);
  assert.deepEqual(result.routeSnapshot.legs.map(leg => leg.type), ["LOCAL_PICKUP", "INTERSTATE_TRANSPORT", "FINAL_MILE"]);
  assert.equal(result.totals.customerChargeMinor, "6000");
  assert.equal(result.totals.platformChargeMinor, "300");
  assert.equal(result.totals.totalCustomerChargeMinor, "6300");
  assert.deepEqual(result.legs.map(leg => leg.packages[0].tariff.id), ["pickup", "linehaul", "final"]);
  assert.equal(result.executionReadiness.status, "NOT_ASSESSED");
});

function canonicalOperationalClient({ disabledCorridor = false, omitOriginLocalTariff = false } = {}) {
  const originEndpoint = { id: "endpoint-lga-a", scope: "LGA", stateId: "state-a", lgaId: "lga-a", canonicalKey: "LGA:lga-a" };
  const destinationEndpoint = { id: "endpoint-lga-b", scope: "LGA", stateId: "state-b", lgaId: "lga-b", canonicalKey: "LGA:lga-b" };
  const corridor = {
    id: "corridor-a-to-b", serviceType: "PARCEL_DELIVERY", isEnabled: !disabledCorridor,
    startsAt: null, endsAt: null, allowsLgaFallback: false, policyVersion: 5,
    originEndpoint, destinationEndpoint,
  };
  const tariffs = [
    ...(!omitOriginLocalTariff ? [tariff("LOCAL_LGA", "LOCAL_PICKUP", { geographicEndpointId: originEndpoint.id }, "pickup-lga", 1000)] : [
      tariff("LOCAL_ZONE", "LOCAL_PICKUP", { serviceZoneId: "zone-a" }, "legacy-pickup", 1000),
    ]),
    tariff("HUB_PAIR", "INTERSTATE_TRANSPORT", { originHubPointId: "hub-a", destinationHubPointId: "hub-b" }, "linehaul", 2000),
    tariff("LOCAL_LGA", "FINAL_MILE", { geographicEndpointId: destinationEndpoint.id }, "final-lga", 3000),
  ];
  const tx = {
    state: { findUnique: async ({ where }) => ({ id: where.id, isActive: true, country: { isActive: true } }) },
    lGA: { findFirst: async ({ where }) => ({ id: where.id, stateId: where.stateId }) },
    serviceZoneLga: { findMany: async ({ where }) => [{
      serviceZoneId: where.lgaId === "lga-a" ? "zone-a" : "zone-b",
      lgaId: where.lgaId, stateId: where.stateId,
    }] },
    geographicEndpoint: { findUnique: async ({ where }) => where.canonicalKey === "LGA:lga-a" ? originEndpoint : destinationEndpoint },
    geographicCorridor: { findUnique: async () => corridor },
    platformOperationalTariffAvailability: {
      findFirst: async ({ where }) => ({ id: `availability-${where.scope}-${where.legType}`, isEnabled: true, startsAt: null, endsAt: null }),
    },
    platformOperationalTariff: {
      findMany: async ({ where }) => tariffs.filter(item =>
        item.scope === where.scope && item.legType === where.legType
        && item.serviceZoneId === where.serviceZoneId
        && item.geographicEndpointId === where.geographicEndpointId
        && item.originHubPointId === where.originHubPointId
        && item.destinationHubPointId === where.destinationHubPointId
        && item.parcelCategory === "other" && item.currency === where.currency && item.status === "ACTIVE"),
    },
  };
  return { tx, corridor };
}

const canonicalRequest = {
  pickupStateId: "state-a", pickupLgaId: "lga-a",
  destinationStateId: "state-b", destinationLgaId: "lga-b",
};

test("canonical hub-assisted pricing uses pickup LGA, exact hub pair and destination LGA tariffs", async () => {
  const { tx } = canonicalOperationalClient();
  const result = await assessPlatformOperationalTariffs({
    tx, route, packages, currency: "NGN", now, geographicRequest: canonicalRequest,
  });
  assert.equal(result.status, "QUOTED");
  assert.equal(result.routeSnapshot.geographicResolution.corridor.id, "corridor-a-to-b");
  assert.equal(result.routeSnapshot.geographicResolution.corridor.policyVersion, 5);
  assert.deepEqual(result.legs.map(leg => leg.packages[0].tariff.id), ["pickup-lga", "linehaul", "final-lga"]);
  assert.equal(result.legs[0].packages[0].tariff.scope, "LOCAL_LGA");
  assert.equal(result.legs[0].packages[0].tariff.geographicEndpointId, "endpoint-lga-a");
  assert.equal(result.legs[2].packages[0].tariff.geographicEndpointId, "endpoint-lga-b");
});

test("canonical hub-assisted pricing does not fall back to a legacy LOCAL_ZONE tariff", async () => {
  const { tx } = canonicalOperationalClient({ omitOriginLocalTariff: true });
  const result = await assessPlatformOperationalTariffs({
    tx, route, packages, currency: "NGN", now, geographicRequest: canonicalRequest,
  });
  assert.equal(result.status, "NO_COVERAGE");
  assert.match(result.reason, /No active operational tariff matches package/);
  assert.equal(result.routeSnapshot.geographicRequest.pickupLgaId, "lga-a");
});

test("disabled canonical corridor blocks hub-assisted quote before local or hub tariffs are used", async () => {
  const { tx } = canonicalOperationalClient({ disabledCorridor: true });
  const result = await assessPlatformOperationalTariffs({
    tx, route, packages, currency: "NGN", now, geographicRequest: canonicalRequest,
  });
  assert.equal(result.status, "NO_COVERAGE");
  assert.match(result.reason, /CORRIDOR_DISABLED/);
  assert.equal(result.legs.length, 0);
});

test("fails closed when exact-scope availability is absent", async () => {
  const tx = client({ missingAvailability: true });
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "NO_COVERAGE");
});

test("fails closed on ambiguous matching tariff bands", async () => {
  const tx = client({ duplicatePickup: true });
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "PRICING_AMBIGUOUS");
});

test("requires measurements instead of estimating package weight", async () => {
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route, packages: [{ ...packages[0], weightGrams: null }], currency: "NGN", now,
  });
  assert.equal(result.status, "REQUIRES_MEASUREMENT");
});

test("does not charge handling when package attribution is missing", async () => {
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route, packages, currency: "NGN", now,
    handlingOperations: [{
      id: "operation-1", status: "COMPLETED", operationType: "REPACKAGING",
      authorizedByUserId: "ops-1", authorizedAt: now,
      customerAuthorizedByUserId: "customer-1", customerAuthorizedAt: now,
      completedByUserId: "hub-1", completedAt: now,
    }],
  });
  assert.equal(result.status, "REQUIRES_OPERATIONAL_REVIEW");
  assert.equal(result.handling.status, "PACKAGE_ATTRIBUTION_REQUIRED");
});

test("requires manual assessment above the canonical 30 kg ceiling", async () => {
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route, packages: [{ ...packages[0], weightGrams: 30001 }], currency: "NGN", now,
  });
  assert.equal(result.status, "REQUIRES_MANUAL_ASSESSMENT");
});

test("does not charge a completed handling operation without package attribution", async () => {
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route, packages, currency: "NGN", now,
    handlingOperations: [{
      id: "operation-1", status: "COMPLETED",
      authorizedByUserId: "ops-1", authorizedAt: now,
      customerAuthorizedByUserId: "customer-1", customerAuthorizedAt: now,
      completedByUserId: "hub-1", completedAt: now,
    }],
  });
  assert.equal(result.status, "REQUIRES_OPERATIONAL_REVIEW");
  assert.equal(result.handling.status, "PACKAGE_ATTRIBUTION_REQUIRED");
});

test("does not charge cancelled handling operations", async () => {
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route, packages, currency: "NGN", now,
    handlingOperations: [{ id: "cancelled-op", status: "CANCELLED" }],
  });
  assert.equal(result.status, "QUOTED");
  assert.equal(result.handling.status, "NO_CHARGEABLE_OPERATIONS");
});

test("rejects a hub-assisted route missing its interstate segment", async () => {
  const malformedRoute = { ...route, legs: [route.legs[0], route.legs[2]] };
  await assert.rejects(
    assessPlatformOperationalTariffs({ tx: client(), route: malformedRoute, packages, currency: "NGN", now }),
    error => error.code === "INVALID_OPERATIONAL_TARIFF_ASSESSMENT_INPUT",
  );
});

test("rejects non-hub-assisted routes and invalid route topology", async () => {
  await assert.rejects(
    assessPlatformOperationalTariffs({ tx: client(), route: { ...route, routeMode: "END_TO_END" }, packages, currency: "NGN", now }),
    error => error.code === "INVALID_OPERATIONAL_TARIFF_ASSESSMENT_INPUT",
  );
});

test("hub-assisted assessment rejects categories outside the shared package registry", async () => {
  await assert.rejects(
    assessPlatformOperationalTariffs({
      tx: client(), route,
      packages: [{ ...packages[0], packageCategory: "fragile" }],
      currency: "NGN", now,
    }),
    error => error.code === "INVALID_OPERATIONAL_TARIFF_ASSESSMENT_INPUT",
  );
});

test("prices same-State sender hub drop-off as one hub-origin final-mile leg", async () => {
  const directRoute = {
    routeMode: "HUB_DROP_OFF_DIRECT",
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: "hub-origin",
    originHub: { id: "hub-origin", name: "Origin Hub" },
    destinationHub: null,
    legs: [{
      sequence: 1, type: "FINAL_MILE",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: "hub-origin", destinationHubPointId: null,
      originLatitude: 7.4, originLongitude: 4.2,
      destinationLatitude: 7.5, destinationLongitude: 4.3,
    }],
  };
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route: directRoute, packages, currency: "NGN", now,
  });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["FINAL_MILE"]);
  assert.equal(result.legs[0].originHubPointId, "hub-origin");
  assert.equal(result.legs[0].packages[0].tariff.id, "final");
  assert.equal(result.totals.customerChargeMinor, "3000");
  assert.equal(result.totals.totalCustomerChargeMinor, "3100");
});

test("prices cross-State sender hub drop-off with only origin-hub linehaul and destination final mile", async () => {
  const dropOffRoute = {
    routeMode: "HUB_DROP_OFF_HUB_ASSISTED",
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: "hub-a",
    originHub: { id: "hub-a", name: "Origin Hub" },
    destinationHub: { id: "hub-b", name: "Destination Hub" },
    legs: [
      {
        sequence: 1, type: "INTERSTATE_TRANSPORT",
        originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
        originHubPointId: "hub-a", destinationHubPointId: "hub-b",
        originLatitude: 7.4, originLongitude: 4.2,
        destinationLatitude: 7.5, destinationLongitude: 4.3,
      },
      {
        sequence: 2, type: "FINAL_MILE",
        originServiceZoneId: "zone-b", destinationServiceZoneId: "zone-b",
        originHubPointId: "hub-b", destinationHubPointId: null,
        originLatitude: 7.5, originLongitude: 4.3,
        destinationLatitude: 7.6, destinationLongitude: 4.4,
      },
    ],
  };
  const result = await assessPlatformOperationalTariffs({
    tx: client(), route: dropOffRoute, packages, currency: "NGN", now,
  });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["INTERSTATE_TRANSPORT", "FINAL_MILE"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "linehaul");
  assert.equal(result.legs[1].packages[0].tariff.id, "final");
  assert.equal(result.totals.customerChargeMinor, "5000");
  assert.equal(result.totals.totalCustomerChargeMinor, "5200");
});

test("rejects sender hub drop-off routes that fabricate a sender pickup leg", async () => {
  const malformed = {
    routeMode: "HUB_DROP_OFF_HUB_ASSISTED",
    legs: [
      { sequence: 1, type: "LOCAL_PICKUP", originServiceZoneId: "zone-a", destinationHubPointId: "hub-a" },
      { sequence: 2, type: "INTERSTATE_TRANSPORT", originHubPointId: "hub-a", destinationHubPointId: "hub-b" },
      { sequence: 3, type: "FINAL_MILE", destinationServiceZoneId: "zone-b", originHubPointId: "hub-b" },
    ],
  };
  await assert.rejects(
    assessPlatformOperationalTariffs({ tx: client(), route: malformed, packages, currency: "NGN", now }),
    error => error.code === "INVALID_OPERATIONAL_TARIFF_ASSESSMENT_INPUT",
  );
});

test("same-State cross-LGA hub drop-off uses the destination LGA final-mile tariff", async () => {
  const { tx } = canonicalOperationalClient();
  const directRoute = {
    routeMode: "HUB_DROP_OFF_DIRECT",
    senderHandoffMode: "HUB_DROP_OFF",
    senderHubPointId: "hub-origin",
    legs: [{
      sequence: 1, type: "FINAL_MILE",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: "hub-origin", destinationHubPointId: null,
      originLatitude: 7.4, originLongitude: 4.2,
      destinationLatitude: 7.5, destinationLongitude: 4.3,
    }],
  };
  const result = await assessPlatformOperationalTariffs({
    tx, route: directRoute, packages, currency: "NGN", now,
    geographicRequest: canonicalRequest,
  });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["FINAL_MILE"]);
  assert.equal(result.legs[0].geographicEndpointId, "endpoint-lga-b");
  assert.equal(result.legs[0].packages[0].tariff.id, "final-lga");
  assert.equal(result.routeSnapshot.senderHubPointId, "hub-origin");
  assert.equal(result.routeSnapshot.routePlanVersion, 2);
});

test("prices same-State sender-hub to recipient-hub collection with a HUB_TRANSFER tariff", async () => {
  const tx = client();
  const hubTransferTariff = tariff("HUB_PAIR", "HUB_TRANSFER", {
    originHubPointId: "hub-origin", destinationHubPointId: "hub-destination",
  }, "same-state-hub-transfer", 1800);
  tx.platformOperationalTariff.findMany = async ({ where }) =>
    where.scope === "HUB_PAIR" && where.legType === "HUB_TRANSFER"
      && where.originHubPointId === "hub-origin" && where.destinationHubPointId === "hub-destination"
      ? [hubTransferTariff] : [];
  const route = {
    routeMode: "HUB_COLLECTION_DIRECT",
    senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-origin",
    recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination",
    legs: [{
      sequence: 1, type: "HUB_TRANSFER",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: "hub-origin", destinationHubPointId: "hub-destination",
    }],
  };
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["HUB_TRANSFER"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "same-state-hub-transfer");
  assert.equal(result.routeSnapshot.recipientHubPointId, "hub-destination");
  assert.equal(result.routeSnapshot.routePlanVersion, 3);
});

test("prices cross-State address pickup to recipient collection without a final-mile tariff", async () => {
  const tx = client();
  const route = {
    routeMode: "HUB_COLLECTION_HUB_ASSISTED",
    senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null,
    recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-b",
    originHub: { id: "hub-a", name: "Origin Hub" },
    destinationHub: { id: "hub-b", name: "Destination Hub" },
    legs: [
      {
        sequence: 1, type: "LOCAL_PICKUP",
        originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-a",
        originHubPointId: null, destinationHubPointId: "hub-a",
      },
      {
        sequence: 2, type: "INTERSTATE_TRANSPORT",
        originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
        originHubPointId: "hub-a", destinationHubPointId: "hub-b",
      },
    ],
  };
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["LOCAL_PICKUP", "INTERSTATE_TRANSPORT"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "pickup");
  assert.equal(result.legs[1].packages[0].tariff.id, "linehaul");
  assert.equal(result.totals.customerChargeMinor, "3000");
  assert.equal(result.routeSnapshot.recipientHandoffMode, "HUB_COLLECTION");
  assert.equal(result.routeSnapshot.routePlanVersion, 3);
});

test("prices cross-State sender-hub to recipient collection with no recipient final-mile leg", async () => {
  const tx = client();
  const route = {
    routeMode: "HUB_COLLECTION_HUB_ASSISTED",
    senderHandoffMode: "HUB_DROP_OFF", senderHubPointId: "hub-a",
    recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-b",
    originHub: { id: "hub-a", name: "Origin Hub" },
    destinationHub: { id: "hub-b", name: "Destination Hub" },
    legs: [{
      sequence: 1, type: "INTERSTATE_TRANSPORT",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: "hub-a", destinationHubPointId: "hub-b",
    }],
  };
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["INTERSTATE_TRANSPORT"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "linehaul");
});

test("prices same-State address pickup directly to the selected recipient hub", async () => {
  const route = {
    routeMode: "HUB_COLLECTION_DIRECT",
    senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null,
    recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-destination",
    originHub: null, destinationHub: { id: "hub-destination", name: "Destination Hub" },
    legs: [{
      sequence: 1, type: "LOCAL_PICKUP",
      originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
      originHubPointId: null, destinationHubPointId: "hub-destination",
    }],
  };
  const result = await assessPlatformOperationalTariffs({ tx: client(), route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["LOCAL_PICKUP"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "pickup");
  assert.equal(result.routeSnapshot.recipientHubPointId, "hub-destination");
  assert.equal(result.routeSnapshot.routePlanVersion, 3);
});

test("prices same-State cross-LGA address pickup through a local hub and HUB_TRANSFER", async () => {
  const tx = client();
  const transfer = tariff("HUB_PAIR", "HUB_TRANSFER", {
    originHubPointId: "hub-a", destinationHubPointId: "hub-b",
  }, "same-state-transfer", 1200);
  const originalFindMany = tx.platformOperationalTariff.findMany;
  tx.platformOperationalTariff.findMany = async ({ where }) => {
    if (where.scope === "HUB_PAIR" && where.legType === "HUB_TRANSFER") return [transfer];
    return originalFindMany({ where });
  };
  const route = {
    routeMode: "HUB_COLLECTION_DIRECT",
    senderHandoffMode: "ADDRESS_PICKUP", senderHubPointId: null,
    recipientHandoffMode: "HUB_COLLECTION", recipientHubPointId: "hub-b",
    originHub: { id: "hub-a", name: "Origin Hub" },
    destinationHub: { id: "hub-b", name: "Destination Hub" },
    legs: [
      {
        sequence: 1, type: "LOCAL_PICKUP",
        originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-a",
        originHubPointId: null, destinationHubPointId: "hub-a",
      },
      {
        sequence: 2, type: "HUB_TRANSFER",
        originServiceZoneId: "zone-a", destinationServiceZoneId: "zone-b",
        originHubPointId: "hub-a", destinationHubPointId: "hub-b",
      },
    ],
  };
  const result = await assessPlatformOperationalTariffs({ tx, route, packages, currency: "NGN", now });
  assert.equal(result.status, "QUOTED");
  assert.deepEqual(result.legs.map(leg => leg.type), ["LOCAL_PICKUP", "HUB_TRANSFER"]);
  assert.equal(result.legs[0].packages[0].tariff.id, "pickup");
  assert.equal(result.legs[1].packages[0].tariff.id, "same-state-transfer");
  assert.equal(result.totals.customerChargeMinor, "2200");
});
