import test from "node:test";
import assert from "node:assert/strict";
import { createGeographicCorridorResolver } from "./geographic-corridor-resolver.service.js";

const now = new Date("2026-12-21T12:00:00.000Z");
const input = {
  serviceType: "PARCEL_DELIVERY",
  originStateId: "state-a",
  originLgaId: "lga-a",
  destinationStateId: "state-b",
  destinationLgaId: "lga-b",
  now,
};

const endpoint = (id, scope, stateId, lgaId = null) => ({
  id, scope, stateId, lgaId,
  canonicalKey: scope === "LGA" ? `LGA:${lgaId}` : `STATE:${stateId}`,
});

const corridor = (id, originEndpoint, destinationEndpoint, overrides = {}) => ({
  id,
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  startsAt: null,
  endsAt: null,
  allowsLgaFallback: false,
  policyVersion: 3,
  originEndpoint,
  destinationEndpoint,
  ...overrides,
});

function createHarness({
  exact = null,
  fallback = null,
  reverse = null,
  originServiceEnabled = true,
  destinationServiceEnabled = true,
  originStateActive = true,
  destinationStateActive = true,
  originCountryActive = true,
  destinationCountryActive = true,
} = {}) {
  const originLgaEndpoint = endpoint("endpoint-lga-a", "LGA", "state-a", "lga-a");
  const destinationLgaEndpoint = endpoint("endpoint-lga-b", "LGA", "state-b", "lga-b");
  const originStateEndpoint = endpoint("endpoint-state-a", "STATE", "state-a");
  const destinationStateEndpoint = endpoint("endpoint-state-b", "STATE", "state-b");
  const endpoints = new Map([
    [originLgaEndpoint.canonicalKey, originLgaEndpoint],
    [destinationLgaEndpoint.canonicalKey, destinationLgaEndpoint],
    [originStateEndpoint.canonicalKey, originStateEndpoint],
    [destinationStateEndpoint.canonicalKey, destinationStateEndpoint],
  ]);
  const corridors = new Map();
  if (exact) corridors.set("endpoint-lga-a|endpoint-lga-b", exact);
  if (fallback) corridors.set("endpoint-state-a|endpoint-state-b", fallback);
  if (reverse) corridors.set("endpoint-lga-b|endpoint-lga-a", reverse);

  const states = new Map([
    ["state-a", { id: "state-a", isActive: originStateActive, country: { isActive: originCountryActive } }],
    ["state-b", { id: "state-b", isActive: destinationStateActive, country: { isActive: destinationCountryActive } }],
  ]);
  const tx = {
    state: {
      findUnique: async ({ where }) => states.get(where.id) ?? null,
    },
    lGA: {
      findFirst: async ({ where }) => where.id === "lga-a" && where.stateId === "state-a"
        ? { id: "lga-a", stateId: "state-a" }
        : where.id === "lga-b" && where.stateId === "state-b"
          ? { id: "lga-b", stateId: "state-b" }
          : where.id === "lga-c" && where.stateId === "state-a"
            ? { id: "lga-c", stateId: "state-a" }
            : null,
    },
    serviceZoneLga: {
      findMany: async ({ where }) => {
        if (where.lgaId === "lga-a" && originServiceEnabled) return [{ serviceZoneId: "zone-a", lgaId: "lga-a", stateId: "state-a" }];
        if (where.lgaId === "lga-b" && destinationServiceEnabled) return [{ serviceZoneId: "zone-b", lgaId: "lga-b", stateId: "state-b" }];
        if (where.lgaId === "lga-c") return [{ serviceZoneId: "zone-c", lgaId: "lga-c", stateId: "state-a" }];
        return [];
      },
    },
    geographicEndpoint: {
      findUnique: async ({ where }) => endpoints.get(where.canonicalKey) ?? null,
    },
    geographicCorridor: {
      findUnique: async ({ where }) => {
        const key = `${where.originEndpointId_destinationEndpointId_serviceType.originEndpointId}|${where.originEndpointId_destinationEndpointId_serviceType.destinationEndpointId}`;
        return corridors.get(key) ?? null;
      },
    },
  };
  return { resolver: createGeographicCorridorResolver({ tx }), tx };
}

test("exact LGA corridor wins over an enabled State fallback", async () => {
  const exact = corridor("exact", endpoint("endpoint-lga-a", "LGA", "state-a", "lga-a"), endpoint("endpoint-lga-b", "LGA", "state-b", "lga-b"));
  const fallback = corridor("state-fallback", endpoint("endpoint-state-a", "STATE", "state-a"), endpoint("endpoint-state-b", "STATE", "state-b"), { allowsLgaFallback: true });
  const { resolver } = createHarness({ exact, fallback });
  const result = await resolver.resolve(input);
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.matchMode, "EXACT_LGA");
  assert.equal(result.corridor.id, "exact");
  assert.equal(result.corridor.policyVersion, 3);
});

test("an existing disabled exact LGA corridor blocks State fallback", async () => {
  const exact = corridor("exact-disabled", endpoint("endpoint-lga-a", "LGA", "state-a", "lga-a"), endpoint("endpoint-lga-b", "LGA", "state-b", "lga-b"), { isEnabled: false });
  const fallback = corridor("state-fallback", endpoint("endpoint-state-a", "STATE", "state-a"), endpoint("endpoint-state-b", "STATE", "state-b"), { allowsLgaFallback: true });
  const { resolver } = createHarness({ exact, fallback });
  const result = await resolver.resolve(input);
  assert.equal(result.status, "CORRIDOR_DISABLED");
  assert.equal(result.matchMode, "EXACT_LGA");
  assert.equal(result.corridorId, "exact-disabled");
});

test("an expired exact LGA corridor blocks State fallback at the half-open end boundary", async () => {
  const exact = corridor("exact-expired", endpoint("endpoint-lga-a", "LGA", "state-a", "lga-a"), endpoint("endpoint-lga-b", "LGA", "state-b", "lga-b"), { endsAt: now });
  const fallback = corridor("state-fallback", endpoint("endpoint-state-a", "STATE", "state-a"), endpoint("endpoint-state-b", "STATE", "state-b"), { allowsLgaFallback: true });
  const { resolver } = createHarness({ exact, fallback });
  assert.equal((await resolver.resolve(input)).status, "CORRIDOR_EXPIRED");
});

test("State fallback resolves only when explicitly authorized and effective", async () => {
  const fallback = corridor("state-fallback", endpoint("endpoint-state-a", "STATE", "state-a"), endpoint("endpoint-state-b", "STATE", "state-b"), { allowsLgaFallback: true });
  const { resolver } = createHarness({ fallback });
  const result = await resolver.resolve(input);
  assert.equal(result.status, "RESOLVED");
  assert.equal(result.matchMode, "AUTHORIZED_STATE_FALLBACK");
  assert.equal(result.corridor.id, "state-fallback");
  assert.equal(result.origin.lgaId, "lga-a");
  assert.equal(result.destination.lgaId, "lga-b");
});

test("State corridor without explicit fallback permission is rejected", async () => {
  const fallback = corridor("state-fallback", endpoint("endpoint-state-a", "STATE", "state-a"), endpoint("endpoint-state-b", "STATE", "state-b"));
  const { resolver } = createHarness({ fallback });
  const result = await resolver.resolve(input);
  assert.equal(result.status, "STATE_FALLBACK_NOT_AUTHORIZED");
});

test("reverse-direction LGA corridor is never used for a forward request", async () => {
  const reverse = corridor("reverse", endpoint("endpoint-lga-b", "LGA", "state-b", "lga-b"), endpoint("endpoint-lga-a", "LGA", "state-a", "lga-a"));
  const { resolver } = createHarness({ reverse });
  assert.equal((await resolver.resolve(input)).status, "CORRIDOR_UNAVAILABLE");
});

test("both endpoint LGAs must have effective service availability", async () => {
  const { resolver } = createHarness({ destinationServiceEnabled: false });
  assert.equal((await resolver.resolve(input)).status, "DESTINATION_SERVICE_UNAVAILABLE");
});

test("inactive State or country blocks endpoint service before corridor lookup", async () => {
  const inactiveState = createHarness({ originStateActive: false });
  assert.equal((await inactiveState.resolver.resolve(input)).status, "ORIGIN_STATE_UNAVAILABLE");
  const inactiveCountry = createHarness({ destinationCountryActive: false });
  assert.equal((await inactiveCountry.resolver.resolve(input)).status, "DESTINATION_STATE_UNAVAILABLE");
});

test("same-State requests cannot use State-to-State fallback", async () => {
  const sameStateInput = { ...input, destinationStateId: "state-a", destinationLgaId: "lga-c" };
  const { resolver } = createHarness();
  assert.equal((await resolver.resolve(sameStateInput)).status, "STATE_FALLBACK_NOT_APPLICABLE");
});

test("invalid transaction timestamp is rejected", async () => {
  const { resolver } = createHarness();
  await assert.rejects(resolver.resolve({ ...input, now: "2026-12-21T12:00:00.000Z" }), TypeError);
});
