import test from "node:test";
import assert from "node:assert/strict";
import {
  corridorAvailabilityUpdateSchema,
  corridorCreateSchema,
  corridorListSchema,
} from "./geographic-corridors.admin.validators.js";
import { createGeographicCorridorsAdminService } from "./geographic-corridors.admin.service.js";

const stateEndpoint = (stateId, scope = "STATE") => ({ scope, stateId });
const lgaEndpoint = (stateId, lgaId) => ({ scope: "LGA", stateId, lgaId });

test("corridor creation accepts State-to-State and cross-State LGA-to-LGA directed endpoints", () => {
  for (const endpoints of [
    { origin: stateEndpoint("state-a"), destination: stateEndpoint("state-b") },
    { origin: lgaEndpoint("state-a", "lga-a"), destination: lgaEndpoint("state-b", "lga-b") },
  ]) {
    assert.equal(corridorCreateSchema.safeParse({
      ...endpoints,
      serviceType: "PARCEL_DELIVERY",
      reason: "Approve the directed corridor",
    }).success, true);
  }
});

test("corridor creation rejects mixed endpoint scopes, same endpoints and implicit LGA fallback", () => {
  const base = {
    origin: lgaEndpoint("state-a", "lga-a"),
    destination: lgaEndpoint("state-b", "lga-b"),
    serviceType: "PARCEL_DELIVERY",
    reason: "Approve the directed corridor",
  };
  assert.equal(corridorCreateSchema.safeParse({
    ...base,
    destination: stateEndpoint("state-b"),
  }).success, false);
  assert.equal(corridorCreateSchema.safeParse({
    ...base,
    destination: lgaEndpoint("state-a", "lga-a"),
  }).success, false);
  assert.equal(corridorCreateSchema.safeParse({
    ...base,
    allowsLgaFallback: true,
  }).success, false);
});

test("State fallback is explicit and only valid for State-to-State corridors", () => {
  assert.equal(corridorCreateSchema.safeParse({
    origin: stateEndpoint("state-a"),
    destination: stateEndpoint("state-b"),
    serviceType: "PARCEL_DELIVERY",
    allowsLgaFallback: true,
    reason: "Approve State fallback",
  }).success, true);
});

test("corridor effective windows must be half-open and have end after start", () => {
  const base = {
    origin: stateEndpoint("state-a"),
    destination: stateEndpoint("state-b"),
    serviceType: "PARCEL_DELIVERY",
    reason: "Approve the directed corridor",
  };
  assert.equal(corridorCreateSchema.safeParse({
    ...base,
    startsAt: "2026-12-21T10:00:00.000Z",
    endsAt: "2026-12-21T10:00:00.000Z",
  }).success, false);
  assert.equal(corridorAvailabilityUpdateSchema.safeParse({
    isEnabled: true,
    startsAt: "2026-12-22T10:00:00.000Z",
    endsAt: "2026-12-21T10:00:00.000Z",
    reason: "Update availability",
  }).success, false);
});

test("corridor list query parses false as false rather than truthy string", () => {
  const parsed = corridorListSchema.safeParse({ isEnabled: "false", limit: "25" });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.isEnabled, false);
  assert.equal(parsed.data.limit, 25);
});

function createServiceHarness({ existing = null, corridor = null } = {}) {
  const calls = { endpointUpserts: [], creates: [], updates: [], audits: [] };
  const endpoints = new Map();
  const tx = {
    state: { findUnique: async ({ where }) => ({ id: where.id }) },
    lGA: { findFirst: async ({ where }) => ({ id: where.id, stateId: where.stateId }) },
    geographicEndpoint: {
      upsert: async ({ where, create }) => {
        calls.endpointUpserts.push({ where, create });
        const endpoint = endpoints.get(where.canonicalKey) ?? { id: `endpoint-${endpoints.size + 1}`, ...create };
        endpoints.set(where.canonicalKey, endpoint);
        return endpoint;
      },
    },
    geographicCorridor: {
      findUnique: async ({ where }) => where?.id ? corridor : existing,
      create: async ({ data, include }) => {
        calls.creates.push({ data, include });
        return corridor ?? {
          id: "corridor-1",
          ...data,
          originEndpoint: { id: data.originEndpointId, scope: "LGA", stateId: "state-a", lgaId: "lga-a" },
          destinationEndpoint: { id: data.destinationEndpointId, scope: "LGA", stateId: "state-b", lgaId: "lga-b" },
        };
      },
      findUniqueById: async () => corridor,
      update: async ({ where, data, include }) => {
        calls.updates.push({ where, data, include });
        return { ...corridor, ...data };
      },
      findMany: async () => [],
    },
    operationalAuditEvent: {
      create: async ({ data }) => { calls.audits.push(data); return data; },
    },
  };
  const prismaClient = { $transaction: async (callback) => callback(tx) };
  return { service: createGeographicCorridorsAdminService({ prismaClient }), calls, tx };
}

test("creating an LGA corridor resolves canonical endpoint records and writes an actor-attributed audit event", async () => {
  const { service, calls } = createServiceHarness();
  const result = await service.create({
    origin: lgaEndpoint("state-a", "lga-a"),
    destination: lgaEndpoint("state-b", "lga-b"),
    serviceType: "PARCEL_DELIVERY",
    isEnabled: false,
    allowsLgaFallback: false,
    reason: "Configure corridor identity",
  }, "admin-1");

  assert.equal(result.id, "corridor-1");
  assert.equal(calls.endpointUpserts.length, 2);
  assert.equal(calls.endpointUpserts[0].create.canonicalKey, "LGA:lga-a");
  assert.equal(calls.endpointUpserts[1].create.canonicalKey, "LGA:lga-b");
  assert.equal(calls.creates.length, 1);
  assert.equal(calls.creates[0].data.isEnabled, false);
  assert.equal(calls.audits[0].actorUserId, "admin-1");
  assert.equal(calls.audits[0].action, "GEOGRAPHIC_CORRIDOR_CREATED");
  assert.equal(calls.audits[0].reason, "Configure corridor identity");
});

test("duplicate directed corridor identity is rejected without creating another corridor", async () => {
  const { service, calls } = createServiceHarness({ existing: { id: "existing-corridor" } });
  await assert.rejects(service.create({
    origin: stateEndpoint("state-a"),
    destination: stateEndpoint("state-b"),
    serviceType: "PARCEL_DELIVERY",
    reason: "Duplicate corridor attempt",
  }, "admin-1"), { code: "GEOGRAPHIC_CORRIDOR_EXISTS" });
  assert.equal(calls.creates.length, 0);
});

test("updating LGA corridor availability cannot enable State fallback", async () => {
  const corridor = {
    id: "corridor-1",
    policyVersion: 1,
    isEnabled: false,
    startsAt: null,
    endsAt: null,
    allowsLgaFallback: false,
    originEndpoint: { scope: "LGA" },
    destinationEndpoint: { scope: "LGA" },
  };
  const { service, calls } = createServiceHarness({ corridor });
  await assert.rejects(service.updateAvailability("corridor-1", {
    isEnabled: true,
    allowsLgaFallback: true,
    reason: "Try enabling fallback",
  }, "admin-1"), { code: "VALIDATION_ERROR" });
  assert.equal(calls.updates.length, 0);
});

test("availability update preserves omitted windows and records before/after audit snapshots", async () => {
  const corridor = {
    id: "corridor-1",
    isEnabled: false,
    startsAt: null,
    endsAt: null,
    allowsLgaFallback: false,
    originEndpoint: { id: "state-a", scope: "STATE" },
    destinationEndpoint: { id: "state-b", scope: "STATE" },
  };
  const { service, calls, tx } = createServiceHarness({ corridor });
  tx.geographicCorridor.findUnique = async () => corridor;
  tx.geographicCorridor.update = async ({ where, data }) => {
    calls.updates.push({ where, data });
    return { ...corridor, ...data };
  };
  tx.geographicCorridor.findUnique = async ({ where }) => where.id ? corridor : null;

  await service.updateAvailability("corridor-1", {
    isEnabled: true,
    reason: "Enable approved corridor",
  }, "admin-1");

  assert.deepEqual(calls.updates[0].data, { isEnabled: true, policyVersion: { increment: 1 } });
  assert.equal(calls.audits[0].action, "GEOGRAPHIC_CORRIDOR_AVAILABILITY_UPDATED");
  assert.equal(calls.audits[0].before.isEnabled, false);
  assert.equal(calls.audits[0].after.isEnabled, true);
});


test("repeating identical corridor policy does not increment policy version", async () => {
  const corridor = {
    id: "corridor-1",
    policyVersion: 4,
    isEnabled: false,
    startsAt: null,
    endsAt: null,
    allowsLgaFallback: false,
    originEndpoint: { id: "state-a", scope: "STATE" },
    destinationEndpoint: { id: "state-b", scope: "STATE" },
  };
  const { service, calls, tx } = createServiceHarness({ corridor });
  tx.geographicCorridor.findUnique = async ({ where }) => where.id ? corridor : null;
  tx.geographicCorridor.update = async ({ where, data }) => {
    calls.updates.push({ where, data });
    return { ...corridor, ...data };
  };

  await service.updateAvailability("corridor-1", {
    isEnabled: false,
    reason: "Confirm existing corridor policy",
  }, "admin-1");

  assert.deepEqual(calls.updates[0].data, { isEnabled: false });
  assert.equal(calls.audits[0].before.policyVersion, 4);
});
